import { InstanceBase, InstanceStatus } from '@companion-module/base'
import { getActionDefinitions } from './actions.js'
import { getConfigFields } from './config.js'
import { getFeedbackDefinitions } from './feedbacks.js'
import { buildBaseUrl, HomeyClient, HomeyError } from './homey.js'
import { buildModel, capabilityTitle, displayValue, hasCapability } from './model.js'
import { getPresets } from './presets.js'
import { UpgradeScripts } from './upgrades.js'
import { getVariableDefinitions, logicVariableValues } from './variables.js'

const RECONNECT_MS = 10000
const RETRY_MS = 5000
const REBUILD_DEBOUNCE_MS = 1000
const LIST_RELOAD_DEBOUNCE_MS = 2000
/** Changes arriving within this window are sent to Companion together. */
const FLUSH_MS = 100
/** Polling the full device list of a large home every few seconds is heavy; poll it less often. */
const LARGE_HOME_DEVICES = 200
const LARGE_HOME_MIN_POLL_MS = 30000
const REQUIRED_URIS = ['homey:manager:devices']
const OPTIONAL_URIS = ['homey:manager:logic', 'homey:manager:zones', 'homey:manager:flow', 'homey:manager:moods']

/** Fields that change definitions (names, choices, variables) when they change. */
const structureKey = (d) => `${d.name}|${d.zone}|${(d.capabilities ?? []).join(',')}`

export { UpgradeScripts }

export default class HomeyInstance extends InstanceBase {
	constructor(internal) {
		super(internal)
		/** @type {any} */
		this.config = {}
		/** @type {any} */
		this.secrets = {}
		/** @type {HomeyClient | null} */
		this.client = null
		/** @type {Record<string, any>} */
		this.devices = {}
		/** @type {Record<string, any>} */
		this.zones = {}
		/** @type {Record<string, any>} */
		this.flows = {}
		/** @type {Record<string, any>} */
		this.advancedFlows = {}
		/** @type {Record<string, any>} */
		this.moods = {}
		/** @type {Record<string, any>} */
		this.variables = {}
		this.system = null
		this.homeyName = ''
		this.model = buildModel({}, {}, {})
		/** @type {string[]} */
		this.feedbackIds = []
		this.generation = 0
		/** @type {Set<NodeJS.Timeout>} */
		this.timers = new Set()
		this.lastStatus = ''
		this.rebuildTimer = null
		this.pollPending = false
		this.connecting = false
		this.reconnectPending = false
		/** @type {Set<string>} lists waiting to be read again after a change in Homey */
		this.listsToReload = new Set()
		this.listReloadPending = false

		/** Last value sent per Companion variable, so unchanged values are not sent again. */
		this.sentValues = new Map()
		/** @type {Record<string, any>} */
		this.pendingValues = {}
		/** @type {Set<string>} devices whose feedbacks need re-evaluation */
		this.pendingDevices = new Set()
		this.flushTimer = null
		/** @type {Map<string, unknown>} "deviceId/capabilityId" → value written but not yet confirmed */
		this.pendingTargets = new Map()
		/** @type {Set<string>} "deviceId/capabilityId" with a write in flight */
		this.writesInFlight = new Set()

		/** @type {Map<string, Set<string>>} deviceId → feedback instance ids */
		this.feedbacksByDevice = new Map()
		/** @type {Map<string, Set<string>>} feedback instance id → device ids it follows */
		this.deviceByFeedback = new Map()
	}

	getConfigFields() {
		return getConfigFields()
	}

	async init(config, _isFirstInit, secrets) {
		this.config = config ?? {}
		this.secrets = secrets ?? {}
		this.registerDefinitions()
		void this.start()
	}

	async configUpdated(config, secrets) {
		this.config = config ?? {}
		this.secrets = secrets ?? {}
		void this.start()
	}

	async destroy() {
		this.stop()
	}

	// ---------------------------------------------------------------- lifecycle

	stop() {
		this.generation++
		for (const t of this.timers) clearTimeout(t)
		this.timers.clear()
		for (const t of [this.rebuildTimer, this.flushTimer]) if (t) clearTimeout(t)
		this.rebuildTimer = null
		this.flushTimer = null
		this.pendingValues = {}
		this.pendingDevices.clear()
		this.pendingTargets.clear()
		this.writesInFlight.clear()
		this.pollPending = false
		this.connecting = false
		this.reconnectPending = false
		this.listReloadPending = false
		this.listsToReload.clear()
		this.client?.destroy()
		this.client = null
	}

	/**
	 * Runs fn after ms unless the connection was restarted or stopped meanwhile.
	 * @param {() => void} fn
	 * @param {number} ms
	 */
	later(fn, ms) {
		const gen = this.generation
		const t = setTimeout(() => {
			this.timers.delete(t)
			if (gen === this.generation) fn()
		}, ms)
		this.timers.add(t)
	}

	/**
	 * @param {InstanceStatus} status
	 * @param {string | null} [message]
	 */
	setStatus(status, message = null) {
		const key = `${status}|${message ?? ''}`
		if (key === this.lastStatus) return
		this.lastStatus = key
		this.updateStatus(status, message)
		if (message && status !== InstanceStatus.Ok) this.log('warn', message)
	}

	async start() {
		this.stop()
		const gen = this.generation
		const token = String(this.secrets.apiKey ?? '').trim()
		const baseUrl = buildBaseUrl(this.config)
		if (!token) return this.setStatus(InstanceStatus.BadConfig, 'Enter the Homey API key')
		if (!baseUrl)
			return this.setStatus(
				InstanceStatus.BadConfig,
				this.config.connection === 'cloud' ? 'Enter the Homey ID' : 'Enter the Homey IP address',
			)

		this.setStatus(InstanceStatus.Connecting)
		const client = new HomeyClient({
			baseUrl,
			token,
			homeyId: String(this.config.homeyId ?? '').trim(),
			log: (level, msg) => this.log(level, msg),
		})
		this.client = client
		client.on('device', (d) => this.onDevice(d))
		client.on('deviceDelete', (id) => this.onDeviceDelete(id))
		client.on('capability', (deviceId, capabilityId, value) => this.onCapability(deviceId, capabilityId, value))
		client.on('variable', (v) => this.onVariable(v))
		client.on('variableDelete', (id) => this.onVariableDelete(id))
		client.on('listChanged', (manager) => this.onListChanged(manager))
		client.on('realtime', (up) => this.onRealtime(up))

		try {
			await this.loadAll(client, gen)
		} catch (err) {
			if (gen !== this.generation) return
			this.reportError(err)
			// A rejected key will not start working by itself; wait for the user to change the config.
			if (!(err instanceof HomeyError && err.kind === 'auth')) this.later(() => void this.start(), RETRY_MS)
			return
		}
		if (gen !== this.generation) return

		if (this.config.realtime !== false) await this.connectRealtime()
		else {
			this.setReadyStatus()
			this.schedulePoll()
		}
	}

	/**
	 * Reads everything from Homey. Stops without touching state when the connection was restarted meanwhile.
	 * @param {HomeyClient} client
	 * @param {number} gen
	 */
	async loadAll(client, gen) {
		const system = await client.getSystem()
		if (gen !== this.generation) return
		this.system = system
		// The stored id may belong to a Homey this connection pointed at before; the realtime handshake needs this one.
		if (system?.cloudId) client.homeyId = system.cloudId
		if (system?.cloudId && this.config.homeyId !== system.cloudId) {
			this.config = { ...this.config, homeyId: system.cloudId }
			this.saveConfig(this.config, this.secrets)
		}

		const [name, devices, lists] = await Promise.all([
			client.getSystemName().catch(() => null),
			client.getDevices(),
			this.readLists(client, ['zones', 'flow', 'moods', 'logic']),
		])
		if (gen !== this.generation) return
		this.homeyName = typeof name === 'string' ? name : (system?.hostname ?? '')
		Object.assign(this, lists, { devices: devices ?? {} })
		this.rebuild()
		this.log('info', `Connected to ${this.homeyName || 'Homey'}: ${Object.keys(this.devices).length} devices`)
	}

	/**
	 * Reads the lists that are optional for the API key; a missing right gives an empty list.
	 * @param {HomeyClient} client
	 * @param {string[]} which any of zones, flow, moods, logic
	 */
	async readLists(client, which) {
		const optional = async (what, fn) => {
			try {
				return (await fn()) ?? {}
			} catch (err) {
				if (err instanceof HomeyError && (err.kind === 'forbidden' || err.kind === 'notfound')) {
					this.log(
						'info',
						`${what} not available with this API key (${err.message}). Add the right to the key to use them.`,
					)
					return {}
				}
				throw err
			}
		}
		/** @type {Record<string, any>} */
		const out = {}
		await Promise.all(
			which.map(async (list) => {
				if (list === 'zones') out.zones = await optional('Zones', () => client.getZones())
				if (list === 'moods') out.moods = await optional('Moods', () => client.getMoods())
				if (list === 'logic') out.variables = await optional('Homey variables', () => client.getVariables())
				if (list === 'flow') {
					;[out.flows, out.advancedFlows] = await Promise.all([
						optional('Flows', () => client.getFlows()),
						optional('Advanced flows', () => client.getAdvancedFlows()),
					])
				}
			}),
		)
		return out
	}

	/** Ok, or a warning that explains an empty device list. */
	setReadyStatus() {
		if (this.config.zones && !Object.keys(this.zones).length)
			return this.setStatus(
				InstanceStatus.UnknownWarning,
				'A zone filter is set but the API key may not read zones, so no devices are shown. Give the key the zones right.',
			)
		this.setStatus(InstanceStatus.Ok)
	}

	async connectRealtime() {
		const gen = this.generation
		const client = this.client
		if (!client || this.connecting) return
		this.connecting = true
		try {
			await client.connectRealtime(REQUIRED_URIS, OPTIONAL_URIS)
		} catch (err) {
			if (gen !== this.generation) return
			this.connecting = false
			this.queueValue('connected', false)
			this.checkFeedbacks('realtime_connected')
			if (err instanceof HomeyError && (err.kind === 'auth' || err.kind === 'unreachable')) this.reportError(err)
			else
				this.setStatus(
					InstanceStatus.UnknownWarning,
					`Realtime updates unavailable (${err?.message ?? err}); polling instead and retrying`,
				)
			this.schedulePoll()
			if (!(err instanceof HomeyError && err.kind === 'auth')) this.scheduleReconnect()
			return
		}
		if (gen !== this.generation) return
		this.connecting = false

		const failed = await client.setDeviceSubscriptions(this.model.prefixes.keys())
		if (gen !== this.generation) return
		if (failed)
			this.log(
				'warn',
				`Realtime updates could not be set up for ${failed} devices; they are retried on the next reconnect or device list change`,
			)
		this.log('info', `Realtime updates on for ${client.deviceSubs.size} devices`)
		this.setReadyStatus()

		// Catch up on anything that changed while realtime was down or before the subscriptions were in place.
		// A failure here is not a realtime problem: the session stays up and the next change arrives anyway.
		try {
			const [devices, lists] = await Promise.all([
				client.getDevices(),
				this.readLists(client, ['zones', 'flow', 'moods', 'logic']),
			])
			if (gen !== this.generation) return
			const listsChanged = JSON.stringify(lists) !== JSON.stringify(this.listSnapshot())
			Object.assign(this, lists)
			for (const d of Object.values(devices ?? {})) this.onDevice(d)
			if (listsChanged) this.scheduleRebuild()
		} catch (err) {
			if (gen !== this.generation) return
			this.log('warn', `Could not refresh devices after connecting: ${err?.message ?? err}`)
		}
	}

	listSnapshot() {
		return {
			zones: this.zones,
			flows: this.flows,
			advancedFlows: this.advancedFlows,
			moods: this.moods,
			variables: this.variables,
		}
	}

	scheduleReconnect() {
		if (this.reconnectPending) return
		this.reconnectPending = true
		this.later(() => {
			this.reconnectPending = false
			void this.connectRealtime()
		}, RECONNECT_MS)
	}

	/** @param {boolean} up */
	onRealtime(up) {
		this.queueValue('connected', up)
		this.checkFeedbacks('realtime_connected')
		if (up || !this.client || this.client.destroyed) return
		this.setStatus(InstanceStatus.UnknownWarning, 'Realtime connection lost; polling and reconnecting')
		this.schedulePoll()
		this.scheduleReconnect()
	}

	pollInterval() {
		const configured = Number(this.config.pollInterval ?? 5000)
		if (!(configured > 0)) return 0
		return Object.keys(this.devices).length > LARGE_HOME_DEVICES
			? Math.max(configured, LARGE_HOME_MIN_POLL_MS)
			: configured
	}

	schedulePoll() {
		const interval = this.pollInterval()
		if (!interval || this.pollPending) return
		this.pollPending = true
		this.later(async () => {
			this.pollPending = false
			const client = this.client
			if (!client || client.realtimeConnected) return
			try {
				const devices = await client.getDevices()
				if (client !== this.client) return
				for (const d of Object.values(devices ?? {})) this.onDevice(d)
				if (this.config.realtime === false) this.setReadyStatus()
			} catch (err) {
				if (client !== this.client) return
				this.reportError(err)
			}
			this.schedulePoll()
		}, interval)
	}

	/** @param {unknown} err */
	reportError(err) {
		if (err instanceof HomeyError) {
			if (err.kind === 'auth')
				return this.setStatus(InstanceStatus.AuthenticationFailure, 'Homey rejected the API key. Enter a valid key.')
			if (err.kind === 'forbidden')
				return this.setStatus(
					InstanceStatus.InsufficientPermissions,
					`The API key lacks a right Homey needs: ${err.message}`,
				)
			if (err.kind === 'unreachable') {
				// One fixed message, so polling and reconnecting do not flip the status back and forth.
				this.log('debug', err.message)
				return this.setStatus(InstanceStatus.ConnectionFailure, `Cannot reach Homey at ${this.client?.baseUrl ?? ''}`)
			}
		}
		this.setStatus(InstanceStatus.UnknownError, String(err?.message ?? err))
	}

	// ---------------------------------------------------------------- updates

	/**
	 * A full device object, from the device manager, a poll or a catch-up read.
	 * @param {any} d
	 */
	onDevice(d) {
		if (!d?.id) return
		const prev = this.devices[d.id]
		this.devices[d.id] = d
		if (!prev || structureKey(prev) !== structureKey(d)) return this.scheduleRebuild()
		if (!this.model.prefixes.has(d.id)) return
		for (const capabilityId of d.capabilities ?? []) this.queueCapability(d, capabilityId)
		if (prev.available !== d.available) this.pendingDevices.add(d.id)
		this.scheduleFlush()
	}

	/**
	 * One value change, from the device's own realtime subscription.
	 * @param {string} deviceId
	 * @param {string} capabilityId
	 * @param {unknown} value
	 */
	onCapability(deviceId, capabilityId, value) {
		const d = this.devices[deviceId]
		const cap = d?.capabilitiesObj?.[capabilityId]
		if (!cap) return
		if (cap.value === value) return
		cap.value = value
		cap.lastUpdated = new Date().toISOString()
		if (!this.model.prefixes.has(deviceId)) return
		this.queueCapability(d, capabilityId)
		this.pendingDevices.add(deviceId)
		this.scheduleFlush()
	}

	/**
	 * Queues the variable for one capability if it is exposed and its value changed,
	 * and marks the device's feedbacks for re-evaluation when it did.
	 * @param {any} d
	 * @param {string} capabilityId
	 */
	queueCapability(d, capabilityId) {
		const value = displayValue(capabilityId, d.capabilitiesObj?.[capabilityId])
		const id = this.model.variableId(d.id, capabilityId)
		const key = id ?? `${d.id}/${capabilityId}`
		if (this.sentValues.get(key) === value) return
		this.sentValues.set(key, value)
		if (id) this.pendingValues[id] = value
		this.pendingDevices.add(d.id)
	}

	/**
	 * @param {string} id
	 * @param {any} value
	 */
	queueValue(id, value) {
		if (this.sentValues.get(id) === value) return
		this.sentValues.set(id, value)
		this.pendingValues[id] = value
		this.scheduleFlush()
	}

	scheduleFlush() {
		if (this.flushTimer) return
		this.flushTimer = setTimeout(() => this.flush(), FLUSH_MS)
	}

	flush() {
		this.flushTimer = null
		const values = this.pendingValues
		this.pendingValues = {}
		if (Object.keys(values).length) this.setVariableValues(values)
		const ids = []
		for (const deviceId of this.pendingDevices)
			for (const fb of this.feedbacksByDevice.get(deviceId) ?? []) ids.push(fb)
		this.pendingDevices.clear()
		if (ids.length) this.checkFeedbacksById(...ids)
	}

	/** @param {string} id */
	onDeviceDelete(id) {
		if (!id || !this.devices[id]) return
		delete this.devices[id]
		this.scheduleRebuild()
	}

	/** @param {any} v */
	onVariable(v) {
		if (!v?.id) return
		const prev = this.variables[v.id]
		this.variables[v.id] = v
		// Variable ids are made from the name, so a new or renamed variable changes the definitions.
		if (!prev || prev.name !== v.name) return this.scheduleRebuild()
		for (const [id, value] of Object.entries(logicVariableValues(this))) this.queueValue(id, value)
	}

	/** @param {string} id */
	onVariableDelete(id) {
		if (!id || !this.variables[id]) return
		delete this.variables[id]
		this.scheduleRebuild()
	}

	/**
	 * Zones, flows or moods changed in Homey; read that list again (debounced) and rebuild.
	 * @param {string} manager zones | flow | moods
	 */
	onListChanged(manager) {
		this.listsToReload.add(manager)
		if (this.listReloadPending) return
		this.listReloadPending = true
		this.later(async () => {
			this.listReloadPending = false
			const which = [...this.listsToReload]
			this.listsToReload.clear()
			const client = this.client
			if (!client) return
			try {
				const lists = await this.readLists(client, which)
				if (client !== this.client) return
				Object.assign(this, lists)
				this.scheduleRebuild()
			} catch (err) {
				if (client !== this.client) return
				this.log('warn', `Could not read ${which.join(', ')} again: ${err?.message ?? err}`)
			}
		}, LIST_RELOAD_DEBOUNCE_MS)
	}

	scheduleRebuild() {
		if (this.rebuildTimer) return
		this.rebuildTimer = setTimeout(() => {
			this.rebuildTimer = null
			this.rebuild()
		}, REBUILD_DEBOUNCE_MS)
	}

	/** Recomputes the device view and every definition, and sends every value once. */
	rebuild() {
		this.model = buildModel(this.devices, this.zones, this.config)
		this.registerDefinitions()
		this.sentValues.clear()
		/** @type {Record<string, any>} */
		const values = {
			connected: this.client?.realtimeConnected === true,
			homey_name: this.homeyName ?? '',
			...logicVariableValues(this),
		}
		for (const { device } of this.model.list) {
			for (const capabilityId of device.capabilities ?? []) {
				const value = displayValue(capabilityId, device.capabilitiesObj?.[capabilityId])
				const id = this.model.variableId(device.id, capabilityId)
				this.sentValues.set(id ?? `${device.id}/${capabilityId}`, value)
				if (id) values[id] = value
			}
		}
		for (const [id, value] of Object.entries(values)) this.sentValues.set(id, value)
		this.setVariableValues(values)
		const [firstFeedback, ...otherFeedbacks] = this.feedbackIds
		if (firstFeedback) this.checkFeedbacks(firstFeedback, ...otherFeedbacks)
		const client = this.client
		if (client?.realtimeConnected)
			void client.setDeviceSubscriptions(this.model.prefixes.keys()).then((failed) => {
				if (failed && client === this.client)
					this.log(
						'warn',
						`Realtime updates could not be set up for ${failed} devices; they are retried on the next reconnect or device list change`,
					)
			})
	}

	registerDefinitions() {
		this.setActionDefinitions(getActionDefinitions(this))
		const feedbacks = getFeedbackDefinitions(this)
		this.feedbackIds = Object.keys(feedbacks)
		this.setFeedbackDefinitions(feedbacks)
		this.setVariableDefinitions(getVariableDefinitions(this))
		const { structure, presets } = getPresets(this)
		this.setPresetDefinitions(structure, presets)
	}

	// ---------------------------------------------------------------- feedback index

	/**
	 * Records which devices a feedback follows, so a change to one of them re-evaluates it.
	 * @param {string} feedbackId instance id
	 * @param {string | string[]} deviceIds
	 */
	trackFeedback(feedbackId, deviceIds) {
		const next = new Set(Array.isArray(deviceIds) ? deviceIds.map(String) : [String(deviceIds)])
		const prev = this.deviceByFeedback.get(feedbackId)
		if (prev && prev.size === next.size && [...next].every((id) => prev.has(id))) return
		this.untrackFeedback(feedbackId)
		this.deviceByFeedback.set(feedbackId, next)
		for (const deviceId of next) {
			let set = this.feedbacksByDevice.get(deviceId)
			if (!set) this.feedbacksByDevice.set(deviceId, (set = new Set()))
			set.add(feedbackId)
		}
	}

	/** @param {string} feedbackId instance id */
	untrackFeedback(feedbackId) {
		const deviceIds = this.deviceByFeedback.get(feedbackId)
		if (!deviceIds) return
		this.deviceByFeedback.delete(feedbackId)
		for (const deviceId of deviceIds) {
			const set = this.feedbacksByDevice.get(deviceId)
			set?.delete(feedbackId)
			if (set && !set.size) this.feedbacksByDevice.delete(deviceId)
		}
	}

	// ---------------------------------------------------------------- writes

	/** @returns {HomeyClient} */
	requireClient() {
		if (!this.client) throw new Error('Not connected to Homey. Check the connection settings.')
		return this.client
	}

	/**
	 * The value to build on for relative actions (toggle, dim up/down): a value written but not
	 * yet confirmed by the device wins over the last reported one, so quick repeated presses add up.
	 * @param {any} device
	 * @param {string} capabilityId
	 */
	currentValue(device, capabilityId) {
		const key = `${device.id}/${capabilityId}`
		return this.pendingTargets.has(key) ? this.pendingTargets.get(key) : device.capabilitiesObj?.[capabilityId]?.value
	}

	/**
	 * Writes a capability. At most one write per device capability is in flight: while one runs,
	 * further calls only replace the target, and the running write sends the latest target when it
	 * finishes. A fast turn of an encoder therefore sends a few writes, ending on the right value,
	 * instead of one per click. The local copy is updated once the last write is accepted.
	 * @param {string} deviceId
	 * @param {string} capabilityId
	 * @param {unknown} value
	 */
	async setCapability(deviceId, capabilityId, value) {
		const client = this.requireClient()
		const key = `${deviceId}/${capabilityId}`
		this.pendingTargets.set(key, value)
		if (this.writesInFlight.has(key)) return
		this.writesInFlight.add(key)
		let sent
		let first = true
		try {
			for (;;) {
				const target = this.pendingTargets.get(key)
				if (!first && (target === sent || !this.pendingTargets.has(key))) break
				first = false
				try {
					await client.setCapability(deviceId, capabilityId, target)
				} catch (err) {
					this.pendingTargets.delete(key)
					if (err instanceof HomeyError && err.kind === 'forbidden')
						throw new Error('The API key may not control devices. Give it the control right in Homey.')
					throw err
				}
				sent = target
				if (client !== this.client) return
			}
		} finally {
			this.writesInFlight.delete(key)
		}
		if (this.pendingTargets.get(key) === sent) this.pendingTargets.delete(key)
		this.onCapability(deviceId, capabilityId, sent)
	}

	// ---------------------------------------------------------------- choices

	choices() {
		const all = []
		const by = { onoff: [], dim: [], hue: [], temperature: [], thermostat: [] }
		/** @type {Map<string, string>} capability id → label */
		const capabilityIds = new Map()
		const setableIds = new Map()
		const numberIds = new Map()
		for (const { device } of this.model.list) {
			const entry = { id: device.id, label: this.model.label(device) }
			all.push(entry)
			if (hasCapability(device, 'onoff')) by.onoff.push(entry)
			if (hasCapability(device, 'dim')) by.dim.push(entry)
			if (hasCapability(device, 'light_hue')) by.hue.push(entry)
			if (hasCapability(device, 'light_temperature')) by.temperature.push(entry)
			if (hasCapability(device, 'target_temperature')) by.thermostat.push(entry)
			for (const capabilityId of device.capabilities ?? []) {
				const cap = device.capabilitiesObj?.[capabilityId]
				const label = capabilityTitle(capabilityId, cap)
				if (!capabilityIds.has(capabilityId)) capabilityIds.set(capabilityId, label)
				if (cap?.setable !== false && !setableIds.has(capabilityId)) setableIds.set(capabilityId, label)
				if (cap?.setable !== false && cap?.type === 'number' && !numberIds.has(capabilityId))
					numberIds.set(capabilityId, label)
			}
		}
		const toList = (map) =>
			[...map.entries()].map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label, 'nb'))
		const byName = (a, b) => a.label.localeCompare(b.label, 'nb')
		const flows = [
			...Object.values(this.flows)
				.filter((f) => f.triggerable)
				.map((f) => ({ id: `flow:${f.id}`, label: f.name })),
			...Object.values(this.advancedFlows)
				.filter((f) => f.triggerable)
				.map((f) => ({ id: `advanced:${f.id}`, label: `${f.name} (advanced)` })),
		].sort(byName)
		return {
			all,
			...by,
			capabilityIds: toList(capabilityIds),
			setableIds: toList(setableIds),
			numberIds: toList(numberIds),
			flows,
			moods: Object.values(this.moods)
				.map((m) => ({ id: m.id, label: m.name }))
				.sort(byName),
			variables: Object.values(this.variables)
				.map((v) => ({ id: v.id, label: `${v.name} (${v.type})` }))
				.sort(byName),
		}
	}
}
