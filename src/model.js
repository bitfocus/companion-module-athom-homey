/**
 * Turns the Homey API objects into what the module shows: device lists filtered by zone,
 * stable variable ids, display values and dropdown choices.
 */

const TRANSLIT = { æ: 'ae', ø: 'o', å: 'a', ä: 'a', ö: 'o', ü: 'u', ß: 'ss', é: 'e', è: 'e' }

/**
 * Lower-case, ASCII-only id fragment: "Kjøkken lys + vifte" → "kjokken_lys_vifte".
 * @param {string} text
 */
export function slug(text) {
	return (
		String(text ?? '')
			.toLowerCase()
			.replace(/[æøåäöüßéè]/g, (c) => TRANSLIT[c] ?? c)
			.normalize('NFKD')
			.replace(/[̀-ͯ]/g, '')
			.replace(/[^a-z0-9]+/g, '_')
			.replace(/^_+|_+$/g, '') || 'x'
	)
}

/** Capabilities stored 0–1 in Homey that read better as 0–100 %. */
export const PERCENT_CAPABILITIES = new Set([
	'dim',
	'light_hue',
	'light_saturation',
	'light_temperature',
	'volume_set',
	'windowcoverings_set',
])

/**
 * Sub-capabilities such as `dim.output2` share the scale of their base capability.
 * @param {string} capabilityId
 */
export function isPercent(capabilityId) {
	return PERCENT_CAPABILITIES.has(String(capabilityId).split('.')[0])
}

/** Capabilities exposed as variables in the default "control" mode. */
export const CONTROL_CAPABILITIES = new Set([
	'onoff',
	'dim',
	'light_hue',
	'light_saturation',
	'light_temperature',
	'light_mode',
	'target_temperature',
	'measure_temperature',
	'thermostat_mode',
	'volume_set',
	'volume_mute',
	'speaker_playing',
	'speaker_artist',
	'speaker_track',
	'speaker_album',
	'windowcoverings_set',
	'windowcoverings_state',
	'locked',
	'homealarm_state',
])
const CONTROL_PREFIXES = ['alarm_']

/**
 * Which capabilities become Companion variables.
 * @param {{ variableCapabilities?: string, customCapabilities?: string }} config
 * @returns {(capabilityId: string) => boolean}
 */
export function capabilityFilter(config) {
	const mode = config?.variableCapabilities ?? 'control'
	if (mode === 'all') return () => true
	if (mode === 'none') return () => false
	if (mode === 'custom') {
		const list = String(config?.customCapabilities ?? '')
			.split(',')
			.map((s) => s.trim())
			.filter(Boolean)
		return (id) => list.some((entry) => (entry.endsWith('*') ? id.startsWith(entry.slice(0, -1)) : id === entry))
	}
	return (id) => CONTROL_CAPABILITIES.has(id.split('.')[0]) || CONTROL_PREFIXES.some((p) => id.startsWith(p))
}

/**
 * Value for a Companion variable.
 * @param {string} capabilityId
 * @param {any} cap capabilitiesObj entry
 * @returns {string | number | boolean | undefined}
 */
export function displayValue(capabilityId, cap) {
	const value = cap?.value
	if (value === null || value === undefined) return undefined
	if (typeof value === 'number') {
		if (isPercent(capabilityId)) return Math.round(value * 100)
		const decimals = typeof cap.decimals === 'number' ? cap.decimals : 2
		return Number(value.toFixed(Math.min(Math.max(decimals, 0), 4)))
	}
	if (typeof value === 'boolean' || typeof value === 'string') return value
	return JSON.stringify(value)
}

/**
 * Parses text typed in an action or feedback into the type a capability expects.
 * @param {string | number | boolean} input
 * @param {string} type capability type (boolean, number, enum, string)
 * @param {string} [capabilityId]
 */
export function parseValue(input, type, capabilityId) {
	if (type === 'boolean') {
		if (typeof input === 'boolean') return input
		const s = String(input).trim().toLowerCase()
		if (['true', '1', 'on', 'yes', 'på', 'ja'].includes(s)) return true
		if (['false', '0', 'off', 'no', 'av', 'nei'].includes(s)) return false
		throw new Error(`"${input}" is not on/off. Use true or false.`)
	}
	if (type === 'number') {
		const n = typeof input === 'number' ? input : Number(String(input).trim().replace(',', '.'))
		if (!Number.isFinite(n)) throw new Error(`"${input}" is not a number`)
		return capabilityId && isPercent(capabilityId) ? n / 100 : n
	}
	return String(input)
}

/**
 * Index of zones with their full path ("Home > First floor > Office").
 * @param {Record<string, any>} zones
 */
export function zoneIndex(zones) {
	/** @type {Map<string, { name: string, path: string[] }>} */
	const index = new Map()
	const pathOf = (id, seen = new Set()) => {
		const z = zones[id]
		if (!z || seen.has(id)) return []
		seen.add(id)
		return [...pathOf(z.parent, seen), z.name]
	}
	for (const id of Object.keys(zones ?? {})) index.set(id, { name: zones[id].name, path: pathOf(id) })
	return index
}

/**
 * @param {string} filterText comma separated zone names, empty = all
 * @returns {string[]} lower-cased names
 */
export function parseZoneFilter(filterText) {
	return String(filterText ?? '')
		.split(',')
		.map((s) => s.trim().toLowerCase())
		.filter(Boolean)
}

/**
 * A device is included when no filter is set, or when its zone or any parent zone is named in the filter.
 * @param {any} device
 * @param {ReturnType<typeof zoneIndex>} zones
 * @param {string[]} filter
 */
export function deviceInFilter(device, zones, filter) {
	if (!filter.length) return true
	const path = zones.get(device.zone)?.path ?? []
	return path.some((name) => filter.includes(String(name).toLowerCase()))
}

/**
 * Builds the view of the devices the module exposes.
 * @param {Record<string, any>} devices
 * @param {Record<string, any>} zones
 * @param {{ zones?: string, naming?: string, variableCapabilities?: string, customCapabilities?: string }} [config]
 */
export function buildModel(devices, zones, config = {}) {
	const zidx = zoneIndex(zones)
	const filter = parseZoneFilter(config.zones)
	const exposed = capabilityFilter(config)
	const byId = config.naming === 'id'
	const list = Object.values(devices ?? {})
		.filter((d) => d && d.id && deviceInFilter(d, zidx, filter))
		.map((d) => ({ device: d, zoneName: zidx.get(d.zone)?.name ?? '' }))
		.sort((a, b) => a.zoneName.localeCompare(b.zoneName, 'nb') || a.device.name.localeCompare(b.device.name, 'nb'))

	/** @type {Map<string, string>} deviceId → variable prefix */
	const prefixes = new Map()
	const used = new Set()
	for (const { device, zoneName } of list) {
		let prefix = byId ? `dev_${slug(device.id).slice(0, 8)}` : `${slug(zoneName || 'homey')}_${slug(device.name)}`
		if (used.has(prefix)) prefix = `${prefix}_${device.id.slice(0, 4)}`
		used.add(prefix)
		prefixes.set(device.id, prefix)
	}

	return {
		/** @type {{ device: any, zoneName: string }[]} */
		list,
		prefixes,
		exposed,
		/** @param {any} device */
		label(device) {
			const zone = zidx.get(device.zone)?.name
			return zone ? `${zone}: ${device.name}` : device.name
		},
		/** @param {string} deviceId @param {string} capabilityId */
		variableId(deviceId, capabilityId) {
			const prefix = prefixes.get(deviceId)
			return prefix && exposed(capabilityId) ? `${prefix}_${slug(capabilityId)}` : undefined
		},
	}
}

/**
 * @param {any} device
 * @param {string} capabilityId
 */
export function hasCapability(device, capabilityId) {
	return Array.isArray(device?.capabilities) && device.capabilities.includes(capabilityId)
}

/**
 * @param {any} cap capabilitiesObj entry
 */
export function capabilityTitle(capabilityId, cap) {
	const title = typeof cap?.title === 'string' ? cap.title : (cap?.title?.en ?? cap?.title?.no)
	return title ? `${title} (${capabilityId})` : capabilityId
}

/**
 * HSV (0–1) from a 0xRRGGBB number.
 * @param {number} rgb
 */
export function rgbToHsv(rgb) {
	const r = ((rgb >> 16) & 0xff) / 255
	const g = ((rgb >> 8) & 0xff) / 255
	const b = (rgb & 0xff) / 255
	const max = Math.max(r, g, b)
	const min = Math.min(r, g, b)
	const d = max - min
	let h = 0
	if (d !== 0) {
		if (max === r) h = ((g - b) / d) % 6
		else if (max === g) h = (b - r) / d + 2
		else h = (r - g) / d + 4
		h /= 6
		if (h < 0) h += 1
	}
	return { h, s: max === 0 ? 0 : d / max, v: max }
}
