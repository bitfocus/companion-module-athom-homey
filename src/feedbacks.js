import { combineRgb } from '@companion-module/base'
import { displayValue } from './model.js'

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
					choices: [
						{ id: 'eq', label: '=' },
						{ id: 'ne', label: '≠' },
						{ id: 'gt', label: '>' },
						{ id: 'gte', label: '≥' },
						{ id: 'lt', label: '<' },
						{ id: 'lte', label: '≤' },
					],
				},
				{ type: 'textinput', id: 'value', label: 'Value', default: 'true' },
			],
			callback: (fb) => {
				const { options } = fb
				const deviceId = String(options.device)
				const capabilityId = String(options.capability)
				self.trackFeedback(fb.id, deviceId)
				const cap = self.devices[deviceId]?.capabilitiesObj?.[capabilityId]
				const actual = displayValue(capabilityId, cap)
				if (actual === undefined) return false
				const expected = String(options.value ?? '').trim()
				if (typeof actual === 'number') {
					const n = Number(expected.replace(',', '.'))
					if (!Number.isFinite(n)) return false
					switch (options.operator) {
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
				return options.operator === 'ne' ? !equal : options.operator === 'eq' ? equal : false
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
