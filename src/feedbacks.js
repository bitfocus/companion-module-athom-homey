import { combineRgb } from '@companion-module/base'
import { displayValue } from './model.js'

const OPERATORS = [
	{ id: 'eq', label: '=' },
	{ id: 'ne', label: '≠' },
	{ id: 'gt', label: '>' },
	{ id: 'gte', label: '≥' },
	{ id: 'lt', label: '<' },
	{ id: 'lte', label: '≤' },
	{ id: 'in', label: 'is one of (comma separated)' },
]

/**
 * Compares the value Companion shows for a capability with the expected text.
 * Numbers compare as numbers (a comma is read as a decimal point), everything else as
 * case-insensitive text. With "is one of" the expected text is a comma separated list,
 * so decimals in that list are written with a dot.
 * @param {string | number | boolean | undefined} actual
 * @param {string} operator
 * @param {unknown} expectedRaw
 * @returns {boolean}
 */
export function compareValue(actual, operator, expectedRaw) {
	if (actual === undefined) return false
	const expected = String(expectedRaw ?? '').trim()
	if (operator === 'in') {
		return expected
			.split(',')
			.map((v) => v.trim())
			.filter(Boolean)
			.some((item) => compareValue(actual, 'eq', item))
	}
	if (typeof actual === 'number') {
		const n = Number(expected.replace(',', '.'))
		if (!Number.isFinite(n)) return false
		switch (operator) {
			case 'ne':
				return actual !== n
			case 'gt':
				return actual > n
			case 'gte':
				return actual >= n
			case 'lt':
				return actual < n
			case 'lte':
				return actual <= n
			default:
				return actual === n
		}
	}
	const equal = String(actual).toLowerCase() === expected.toLowerCase()
	return operator === 'ne' ? !equal : operator === 'eq' ? equal : false
}

/**
 * Applies all / any / none over the selected devices. An empty selection is never true.
 * @param {string[]} ids
 * @param {string} match
 * @param {(id: string) => boolean} test
 */
export function matchDevices(ids, match, test) {
	if (!ids.length) return false
	if (match === 'any') return ids.some(test)
	if (match === 'none') return !ids.some(test)
	return ids.every(test)
}

/** @param {unknown} value value of a multidropdown option */
const idList = (value) => [...new Set((Array.isArray(value) ? value : value ? [value] : []).map(String))]

/** @param {string[]} labels all / any / none */
const matchOption = ([all, any, none]) => ({
	type: 'dropdown',
	id: 'match',
	label: 'True when',
	default: 'all',
	choices: [
		{ id: 'all', label: all },
		{ id: 'any', label: any },
		{ id: 'none', label: none },
	],
})

/**
 * Every device feedback records which device it follows, so a change to one device
 * re-evaluates only the buttons that show that device.
 * @param {import('./main.js').default} self
 */
export function getFeedbackDefinitions(self) {
	const ch = self.choices()
	const first = (list) => list[0]?.id ?? ''
	const untrack = (fb) => self.untrackFeedback(fb.id)

	return {
		device_on: {
			type: 'boolean',
			name: 'Device is on',
			description: 'True while the device reports onoff = on.',
			defaultStyle: { bgcolor: combineRgb(0, 153, 51), color: combineRgb(255, 255, 255) },
			options: [
				{
					type: 'dropdown',
					id: 'device',
					label: 'Device',
					choices: ch.onoff,
					default: first(ch.onoff),
					allowCustom: true,
				},
			],
			callback: (fb) => {
				const deviceId = String(fb.options.device)
				self.trackFeedback(fb.id, deviceId)
				return self.devices[deviceId]?.capabilitiesObj?.onoff?.value === true
			},
			unsubscribe: untrack,
		},

		device_available: {
			type: 'boolean',
			name: 'Device is unavailable',
			description: 'True while Homey marks the device as unavailable (offline, unreachable, unpaired).',
			defaultStyle: { bgcolor: combineRgb(102, 102, 102), color: combineRgb(255, 255, 255) },
			options: [
				{ type: 'dropdown', id: 'device', label: 'Device', choices: ch.all, default: first(ch.all), allowCustom: true },
			],
			callback: (fb) => {
				const deviceId = String(fb.options.device)
				self.trackFeedback(fb.id, deviceId)
				return self.devices[deviceId]?.available === false
			},
			unsubscribe: untrack,
		},

		capability_compare: {
			type: 'boolean',
			name: 'Device capability compares to a value',
			description: 'Compares the value Companion shows (levels such as dim and volume in %).',
			defaultStyle: { bgcolor: combineRgb(0, 102, 204), color: combineRgb(255, 255, 255) },
			options: [
				{ type: 'dropdown', id: 'device', label: 'Device', choices: ch.all, default: first(ch.all), allowCustom: true },
				{
					type: 'dropdown',
					id: 'capability',
					label: 'Capability',
					choices: ch.capabilityIds,
					default: 'onoff',
					allowCustom: true,
				},
				{
					type: 'dropdown',
					id: 'operator',
					label: 'Is',
					default: 'eq',
					choices: OPERATORS,
				},
				{ type: 'textinput', id: 'value', label: 'Value', default: 'true' },
			],
			callback: (fb) => {
				const { options } = fb
				const deviceId = String(options.device)
				const capabilityId = String(options.capability)
				self.trackFeedback(fb.id, deviceId)
				const cap = self.devices[deviceId]?.capabilitiesObj?.[capabilityId]
				return compareValue(displayValue(capabilityId, cap), String(options.operator), options.value)
			},
			unsubscribe: untrack,
		},

		devices_on: {
			type: 'boolean',
			name: 'Several devices are on',
			description:
				'One check for a group of devices, for example that all disco lights are on. Add or remove devices in the list instead of stacking feedbacks.',
			defaultStyle: { bgcolor: combineRgb(0, 153, 51), color: combineRgb(255, 255, 255) },
			options: [
				{ type: 'multidropdown', id: 'devices', label: 'Devices', choices: ch.onoff, default: [] },
				matchOption(['All of them are on', 'At least one is on', 'All of them are off']),
			],
			callback: (fb) => {
				const ids = idList(fb.options.devices)
				self.trackFeedback(fb.id, ids)
				return matchDevices(
					ids,
					String(fb.options.match),
					(id) => self.devices[id]?.capabilitiesObj?.onoff?.value === true,
				)
			},
			unsubscribe: untrack,
		},

		devices_compare: {
			type: 'boolean',
			name: 'Several devices: capability compares to a value',
			description:
				'Compares the same capability on several devices (levels such as dim and volume in %). "Is one of" takes a comma separated list, for example: heat, auto',
			defaultStyle: { bgcolor: combineRgb(0, 102, 204), color: combineRgb(255, 255, 255) },
			options: [
				{ type: 'multidropdown', id: 'devices', label: 'Devices', choices: ch.all, default: [] },
				{
					type: 'dropdown',
					id: 'capability',
					label: 'Capability',
					choices: ch.capabilityIds,
					default: 'onoff',
					allowCustom: true,
				},
				{ type: 'dropdown', id: 'operator', label: 'Is', default: 'eq', choices: OPERATORS },
				{ type: 'textinput', id: 'value', label: 'Value', default: 'true' },
				matchOption(['All of them match', 'At least one matches', 'None of them match']),
			],
			callback: (fb) => {
				const { options } = fb
				const ids = idList(options.devices)
				const capabilityId = String(options.capability)
				self.trackFeedback(fb.id, ids)
				return matchDevices(ids, String(options.match), (id) =>
					compareValue(
						displayValue(capabilityId, self.devices[id]?.capabilitiesObj?.[capabilityId]),
						String(options.operator),
						options.value,
					),
				)
			},
			unsubscribe: untrack,
		},

		capability_value: {
			type: 'value',
			name: 'Device capability value',
			description:
				'Reports the value of a capability as Companion shows it (levels such as dim and volume in %). In Buttons, store it in a feedback variable and show it with $(self.state.<name>); works for every capability, also those not exposed as variables.',
			options: [
				{ type: 'dropdown', id: 'device', label: 'Device', choices: ch.all, default: first(ch.all), allowCustom: true },
				{
					type: 'dropdown',
					id: 'capability',
					label: 'Capability',
					choices: ch.capabilityIds,
					default: 'dim',
					allowCustom: true,
				},
			],
			callback: (fb) => {
				const deviceId = String(fb.options.device)
				const capabilityId = String(fb.options.capability)
				self.trackFeedback(fb.id, deviceId)
				const value = displayValue(capabilityId, self.devices[deviceId]?.capabilitiesObj?.[capabilityId])
				return value === undefined ? null : value
			},
			unsubscribe: untrack,
		},

		realtime_connected: {
			type: 'boolean',
			name: 'Connected to Homey',
			description: 'True while the realtime connection to Homey is up.',
			defaultStyle: { bgcolor: combineRgb(0, 153, 51), color: combineRgb(255, 255, 255) },
			options: [],
			callback: () => self.client?.realtimeConnected === true,
		},
	}
}
