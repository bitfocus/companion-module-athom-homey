import { EventEmitter } from 'node:events'
import io from 'socket.io-client'

const REQUEST_TIMEOUT_MS = 8000
/** Device and flow lists can be several MB on large homes, especially over the cloud. */
const LIST_TIMEOUT_MS = 30000
const HANDSHAKE_TIMEOUT_MS = 10000
const SUBSCRIBE_BATCH = 25

/** An error from the Homey Web API, with the HTTP status when there was one. */
export class HomeyError extends Error {
	/**
	 * @param {string} message
	 * @param {{ status?: number, kind?: 'auth' | 'forbidden' | 'unreachable' | 'notfound' | 'other' }} [info]
	 */
	constructor(message, info = {}) {
		super(message)
		this.name = 'HomeyError'
		this.status = info.status
		this.kind = info.kind ?? 'other'
	}
}

/**
 * Builds the base URL for a Homey Pro.
 * @param {{ connection?: string, host?: string, homeyId?: string }} config
 * @returns {string} base URL without a trailing slash, or '' when the config is incomplete
 */
export function buildBaseUrl(config) {
	if (config.connection === 'cloud') {
		const id = String(config.homeyId ?? '').trim()
		return id ? `https://${id}.connect.athom.com` : ''
	}
	let host = String(config.host ?? '').trim()
	if (!host) return ''
	if (!/^https?:\/\//i.test(host)) host = `http://${host}`
	try {
		const url = new URL(host)
		return `${url.protocol}//${url.host}`
	} catch {
		return ''
	}
}

/**
 * Talks to one Homey Pro (2023 or later, firmware 12+) through its Web API.
 *
 * REST is used for reads and writes. Realtime updates come over the same Socket.IO
 * session the Homey web app uses: connect, `handshakeClient` with the API key,
 * open the returned namespace, then `subscribe` to manager URIs.
 *
 * Two kinds of subscription are used. `homey:manager:devices` reports devices that are added,
 * removed, renamed, moved or change availability (as full device objects). It does not report
 * every value change. Value changes come per device, on `homey:device:<id>`, as small
 * `capability` events; subscribe to those with `setDeviceSubscriptions`.
 *
 * Events: `device` (full device object), `deviceDelete` (id), `capability` (deviceId, capabilityId, value),
 * `variable` (variable object), `variableDelete` (id), `listChanged` (manager: zones | flow | moods),
 * `realtime` (boolean connected).
 */
export class HomeyClient extends EventEmitter {
	/**
	 * @param {{ baseUrl: string, token: string, homeyId?: string, log?: (level: string, msg: string) => void }} opts
	 */
	constructor(opts) {
		super()
		this.baseUrl = opts.baseUrl
		this.token = opts.token
		this.homeyId = opts.homeyId ?? ''
		this.log = opts.log ?? (() => {})
		/** @type {any} */
		this.socket = null
		/** @type {any} */
		this.ns = null
		this.realtimeConnected = false
		this.destroyed = false
		/** @type {Set<string>} device ids with a live subscription */
		this.deviceSubs = new Set()
	}

	/**
	 * @param {'GET' | 'PUT' | 'POST'} method
	 * @param {string} path path below /api/manager/, e.g. `devices/device/`
	 * @param {unknown} [body]
	 */
	async request(method, path, body) {
		const url = `${this.baseUrl}/api/manager/${path}`
		const timeoutMs = method === 'GET' && path.endsWith('/') ? LIST_TIMEOUT_MS : REQUEST_TIMEOUT_MS
		let res
		let text
		try {
			res = await fetch(url, {
				method,
				headers: {
					Authorization: `Bearer ${this.token}`,
					...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
				},
				body: body === undefined ? undefined : JSON.stringify(body),
				signal: AbortSignal.timeout(timeoutMs),
			})
			text = await res.text()
		} catch (err) {
			const reason =
				err?.name === 'TimeoutError' ? `no answer within ${timeoutMs / 1000} s` : (err?.cause?.code ?? err?.message)
			throw new HomeyError(`Cannot reach Homey at ${this.baseUrl} (${reason})`, { kind: 'unreachable' })
		}
		let data = null
		try {
			data = text ? JSON.parse(text) : null
		} catch {
			data = text
		}
		if (!res.ok) {
			const detail = (data && (data.error_description || data.error || data.message)) || res.statusText
			const kind =
				res.status === 401 ? 'auth' : res.status === 403 ? 'forbidden' : res.status === 404 ? 'notfound' : 'other'
			throw new HomeyError(`Homey ${method} ${path}: ${res.status} ${detail}`, { status: res.status, kind })
		}
		return data
	}

	getSystem() {
		return this.request('GET', 'system/')
	}
	getSystemName() {
		return this.request('GET', 'system/name')
	}
	getZones() {
		return this.request('GET', 'zones/zone/')
	}
	getDevices() {
		return this.request('GET', 'devices/device/')
	}
	getFlows() {
		return this.request('GET', 'flow/flow/')
	}
	getAdvancedFlows() {
		return this.request('GET', 'flow/advancedflow/')
	}
	getMoods() {
		return this.request('GET', 'moods/mood/')
	}
	getVariables() {
		return this.request('GET', 'logic/variable/')
	}

	/**
	 * @param {string} deviceId
	 * @param {string} capabilityId
	 * @param {unknown} value
	 */
	setCapability(deviceId, capabilityId, value) {
		return this.request(
			'PUT',
			`devices/device/${encodeURIComponent(deviceId)}/capability/${encodeURIComponent(capabilityId)}`,
			{ value },
		)
	}

	/**
	 * @param {string} flowId
	 * @param {boolean} advanced
	 */
	triggerFlow(flowId, advanced) {
		return this.request('POST', `flow/${advanced ? 'advancedflow' : 'flow'}/${encodeURIComponent(flowId)}/trigger`, {})
	}

	/** @param {string} moodId */
	setMood(moodId) {
		return this.request('POST', `moods/mood/${encodeURIComponent(moodId)}/set`, {})
	}

	/**
	 * @param {string} variableId
	 * @param {unknown} value
	 */
	setVariable(variableId, value) {
		return this.request('PUT', `logic/variable/${encodeURIComponent(variableId)}`, { variable: { value } })
	}

	/**
	 * Opens the realtime session and resolves once the required URIs are subscribed.
	 * Optional URIs (for example Homey variables, which need their own right on the API key)
	 * are subscribed best-effort. Emits `realtime` true once up and false only when an open
	 * session drops; closing it on purpose (here, in `closeRealtime` or `destroy`) emits nothing.
	 * @param {string[]} required
	 * @param {string[]} [optional]
	 */
	connectRealtime(required, optional = []) {
		this.closeRealtime()
		return new Promise((resolve, reject) => {
			const socket = io(this.baseUrl, {
				transports: ['websocket'],
				autoConnect: false,
				reconnection: false,
				forceNew: true,
			})
			this.socket = socket
			const mine = () => this.socket === socket
			let settled = false
			const finish = (err) => {
				if (settled) return
				settled = true
				clearTimeout(timer)
				if (err) {
					if (mine()) this.closeRealtime()
					reject(err)
				} else resolve()
			}
			const timer = setTimeout(
				() => finish(new HomeyError('Realtime connection timed out', { kind: 'unreachable' })),
				HANDSHAKE_TIMEOUT_MS,
			)
			const dropped = (reason) => {
				finish(new HomeyError(`Realtime connection closed (${reason})`, { kind: 'unreachable' }))
				if (mine()) this.#setRealtime(false)
			}

			socket.on('connect_error', (err) =>
				finish(new HomeyError(`Realtime connection failed (${err?.message ?? err})`, { kind: 'unreachable' })),
			)
			socket.on('disconnect', dropped)

			socket.on('connect', () => {
				socket.emit('handshakeClient', { token: this.token, homeyId: this.homeyId }, (err, result) => {
					if (!mine()) return
					if (err || !result?.namespace) {
						const msg = typeof err === 'string' ? err : (err?.message ?? 'no namespace')
						const kind = /unauthor|token|401/i.test(msg) ? 'auth' : 'other'
						finish(new HomeyError(`Realtime handshake failed (${msg})`, { kind }))
						return
					}
					const ns = socket.io.socket(result.namespace)
					this.ns = ns
					ns.on('connect', async () => {
						try {
							for (const uri of required) await this.#subscribe(ns, uri)
							for (const uri of optional) {
								try {
									await this.#subscribe(ns, uri)
								} catch (subErr) {
									this.log('info', `Realtime updates for ${uri} unavailable: ${subErr?.message ?? subErr}`)
								}
							}
							if (!mine()) return
							this.#setRealtime(true)
							finish()
						} catch (subErr) {
							finish(subErr)
						}
					})
					ns.on('disconnect', dropped)
					ns.on('error', (e) => this.log('debug', `Realtime namespace error: ${e?.message ?? e}`))
					ns.on('homey:manager:devices', (event, data) => {
						if (event === 'device.create' || event === 'device.update') this.emit('device', data)
						else if (event === 'device.delete') this.emit('deviceDelete', data?.id)
					})
					ns.on('homey:manager:logic', (event, data) => {
						if (event === 'variable.create' || event === 'variable.update') this.emit('variable', data)
						else if (event === 'variable.delete') this.emit('variableDelete', data?.id)
					})
					for (const manager of ['zones', 'flow', 'moods']) {
						ns.on(`homey:manager:${manager}`, (event) => this.emit('listChanged', manager, event))
					}
					ns.open()
				})
			})
			socket.open()
		})
	}

	/**
	 * Subscribes to value changes of exactly these devices: new ones are added, others dropped.
	 * Calls are queued so two never run at once; the last requested set wins.
	 * Resolves with the number of devices whose subscription failed.
	 * @param {Iterable<string>} deviceIds
	 * @returns {Promise<number>}
	 */
	setDeviceSubscriptions(deviceIds) {
		const wanted = new Set(deviceIds)
		this.subsQueue = (this.subsQueue ?? Promise.resolve(0)).then(() => this.#syncDeviceSubscriptions(wanted))
		return this.subsQueue
	}

	/** @param {Set<string>} wanted */
	async #syncDeviceSubscriptions(wanted) {
		const ns = this.ns
		if (!ns || !this.realtimeConnected) return 0
		for (const id of [...this.deviceSubs]) {
			if (wanted.has(id)) continue
			const uri = `homey:device:${id}`
			ns.emit('unsubscribe', uri)
			ns.off(uri)
			this.deviceSubs.delete(id)
		}
		const missing = [...wanted].filter((id) => !this.deviceSubs.has(id))
		let failed = 0
		for (let i = 0; i < missing.length; i += SUBSCRIBE_BATCH) {
			if (ns !== this.ns) return failed
			await Promise.all(
				missing.slice(i, i + SUBSCRIBE_BATCH).map(async (id) => {
					if (this.deviceSubs.has(id)) return
					const uri = `homey:device:${id}`
					this.deviceSubs.add(id)
					ns.on(uri, (event, data) => {
						if (event === 'capability' && data?.capabilityId) this.emit('capability', id, data.capabilityId, data.value)
					})
					try {
						await this.#subscribe(ns, uri)
					} catch (err) {
						ns.off(uri)
						this.deviceSubs.delete(id)
						failed++
						this.log('debug', String(err?.message ?? err))
					}
				}),
			)
		}
		return failed
	}

	/**
	 * @param {any} ns
	 * @param {string} uri
	 */
	#subscribe(ns, uri) {
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => reject(new HomeyError(`Subscribing to ${uri} timed out`)), HANDSHAKE_TIMEOUT_MS)
			ns.emit('subscribe', uri, (err) => {
				clearTimeout(timer)
				if (err) reject(new HomeyError(`Cannot subscribe to ${uri} (${err?.message ?? err})`))
				else resolve()
			})
		})
	}

	/** @param {boolean} connected */
	#setRealtime(connected) {
		if (this.realtimeConnected === connected) return
		this.realtimeConnected = connected
		if (!this.destroyed) this.emit('realtime', connected)
	}

	/** Closes the realtime session on purpose. Emits nothing. */
	closeRealtime() {
		const { socket, ns } = this
		this.socket = null
		this.ns = null
		this.deviceSubs.clear()
		this.realtimeConnected = false
		if (ns) {
			ns.removeAllListeners()
			ns.close()
		}
		if (socket) {
			socket.removeAllListeners()
			socket.on('error', () => {})
			socket.close()
		}
	}

	destroy() {
		this.destroyed = true
		this.closeRealtime()
		this.removeAllListeners()
	}
}
