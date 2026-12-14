import { isPercent, parseValue, rgbToHsv } from './model.js'

/** @param {import('./main.js').default} self */
export function getActionDefinitions(self) {
	const ch = self.choices()
	const first = (list) => list[0]?.id ?? ''

	/** @param {string} deviceId */
	const device = (deviceId) => {
		const d = self.devices[deviceId]
		if (!d) throw new Error(`Device ${deviceId || '(none)'} not found on the Homey. Pick it again in the action.`)
		return d
	}

	return {
		onoff: {
			name: 'Device: turn on / off / toggle',
			options: [
				{
					type: 'dropdown',
					id: 'device',
					label: 'Device',
					choices: ch.onoff,
					default: first(ch.onoff),
					allowCustom: true,
				},
				{
					type: 'dropdown',
					id: 'state',
					label: 'Set to',
					default: 'toggle',
					choices: [
						{ id: 'on', label: 'On' },
						{ id: 'off', label: 'Off' },
						{ id: 'toggle', label: 'Toggle' },
					],
				},
			],
			callback: async ({ options }) => {
				const d = device(String(options.device))
				const current = self.currentValue(d, 'onoff') === true
				const value = options.state === 'toggle' ? !current : options.state === 'on'
				await self.setCapability(d.id, 'onoff', value)
			},
		},

		dim: {
			name: 'Device: dim level',
			options: [
				{ type: 'dropdown', id: 'device', label: 'Device', choices: ch.dim, default: first(ch.dim), allowCustom: true },
				{
					type: 'dropdown',
					id: 'mode',
					label: 'Mode',
					default: 'set',
					choices: [
						{ id: 'set', label: 'Set to' },
						{ id: 'up', label: 'Increase by' },
						{ id: 'down', label: 'Decrease by' },
					],
				},
				{ type: 'number', id: 'value', label: 'Percent', default: 50, min: 0, max: 100, step: 1, clampValues: true },
			],
			callback: async ({ options }) => {
				const d = device(String(options.device))
				const current = Number(self.currentValue(d, 'dim') ?? 0)
				const step = Number(options.value) / 100
				let value = options.mode === 'up' ? current + step : options.mode === 'down' ? current - step : step
				value = Math.min(1, Math.max(0, Math.round(value * 100) / 100))
				await self.setCapability(d.id, 'dim', value)
			},
		},

		light_color: {
			name: 'Light: colour',
			options: [
				{ type: 'dropdown', id: 'device', label: 'Light', choices: ch.hue, default: first(ch.hue), allowCustom: true },
				{ type: 'colorpicker', id: 'color', label: 'Colour', default: 0xff0000, returnType: 'number' },
			],
			callback: async ({ options }) => {
				const d = device(String(options.device))
				const rgb = Number(options.color)
				if (!Number.isFinite(rgb)) throw new Error(`"${options.color}" is not a colour`)
				const { h, s } = rgbToHsv(rgb)
				if (d.capabilities?.includes('light_mode')) await self.setCapability(d.id, 'light_mode', 'color')
				await self.setCapability(d.id, 'light_hue', Math.round(h * 1000) / 1000)
				if (d.capabilities?.includes('light_saturation'))
					await self.setCapability(d.id, 'light_saturation', Math.round(s * 1000) / 1000)
			},
		},

		light_temperature: {
			name: 'Light: colour temperature',
			options: [
				{
					type: 'dropdown',
					id: 'device',
					label: 'Light',
					choices: ch.temperature,
					default: first(ch.temperature),
					allowCustom: true,
				},
				{
					type: 'number',
					id: 'value',
					label: 'Temperature (0 = cool, 100 = warm)',
					default: 50,
					min: 0,
					max: 100,
					clampValues: true,
				},
			],
			callback: async ({ options }) => {
				const d = device(String(options.device))
				if (d.capabilities?.includes('light_mode')) await self.setCapability(d.id, 'light_mode', 'temperature')
				await self.setCapability(d.id, 'light_temperature', Number(options.value) / 100)
			},
		},

		target_temperature: {
			name: 'Thermostat: target temperature',
			options: [
				{
					type: 'dropdown',
					id: 'device',
					label: 'Thermostat',
					choices: ch.thermostat,
					default: first(ch.thermostat),
					allowCustom: true,
				},
				{
					type: 'dropdown',
					id: 'mode',
					label: 'Mode',
					default: 'set',
					choices: [
						{ id: 'set', label: 'Set to' },
						{ id: 'up', label: 'Increase by' },
						{ id: 'down', label: 'Decrease by' },
					],
				},
				{ type: 'number', id: 'value', label: '°C', default: 21, min: -20, max: 100, step: 0.5, clampValues: true },
			],
			callback: async ({ options }) => {
				const d = device(String(options.device))
				const cap = d.capabilitiesObj?.target_temperature ?? {}
				const current = Number(self.currentValue(d, 'target_temperature') ?? 20)
				const v = Number(options.value)
				let value = options.mode === 'up' ? current + v : options.mode === 'down' ? current - v : v
				if (typeof cap.min === 'number') value = Math.max(cap.min, value)
				if (typeof cap.max === 'number') value = Math.min(cap.max, value)
				const step = typeof cap.step === 'number' && cap.step > 0 ? cap.step : 0.5
				value = Number((Math.round(value / step) * step).toFixed(2))
				await self.setCapability(d.id, 'target_temperature', value)
			},
		},

		set_capability: {
			name: 'Device: set any capability',
			description: 'For everything the other actions do not cover: speaker controls, curtains, modes and more.',
			options: [
				{ type: 'dropdown', id: 'device', label: 'Device', choices: ch.all, default: first(ch.all), allowCustom: true },
				{
					type: 'dropdown',
					id: 'capability',
					label: 'Capability',
					choices: ch.setableIds,
					default: 'onoff',
					allowCustom: true,
				},
				{
					type: 'textinput',
					id: 'value',
					label: 'Value',
					default: 'true',
					tooltip:
						'On/off: true, false or toggle. Numbers as plain numbers; levels shown as % in Companion (dim, volume, hue…) are given in %. Lists: the option id.',
				},
			],
			callback: async ({ options }) => {
				const d = device(String(options.device))
				const capabilityId = String(options.capability)
				const cap = d.capabilitiesObj?.[capabilityId]
				if (!cap) throw new Error(`${d.name} has no capability ${capabilityId}`)
				if (cap.setable === false) throw new Error(`${d.name}: ${capabilityId} is read-only`)
				const text = String(options.value).trim()
				const value =
					cap.type === 'boolean' && text.toLowerCase() === 'toggle'
						? self.currentValue(d, capabilityId) !== true
						: parseValue(text, cap.type, capabilityId)
				await self.setCapability(d.id, capabilityId, value)
			},
		},

		adjust_capability: {
			name: 'Device: adjust a number capability',
			description:
				'Steps a number up or down from its current value: volume, curtain position, colour temperature, target temperature and more. Made for encoders (Left/Right).',
			options: [
				{ type: 'dropdown', id: 'device', label: 'Device', choices: ch.all, default: first(ch.all), allowCustom: true },
				{
					type: 'dropdown',
					id: 'capability',
					label: 'Capability',
					choices: ch.numberIds,
					default: 'volume_set',
					allowCustom: true,
				},
				{
					type: 'number',
					id: 'delta',
					label: 'Step (in the unit Companion shows, so % for volume and dim)',
					default: 2,
					min: -1000,
					max: 1000,
					step: 0.1,
				},
			],
			callback: async ({ options }) => {
				const d = device(String(options.device))
				const capabilityId = String(options.capability)
				const cap = d.capabilitiesObj?.[capabilityId]
				if (!cap) throw new Error(`${d.name} has no capability ${capabilityId}`)
				if (cap.type !== 'number') throw new Error(`${d.name}: ${capabilityId} is not a number`)
				if (cap.setable === false) throw new Error(`${d.name}: ${capabilityId} is read-only`)
				const scale = isPercent(capabilityId) ? 100 : 1
				const delta = Number(options.delta)
				if (!Number.isFinite(delta)) throw new Error(`"${options.delta}" is not a number`)
				let value = Number(self.currentValue(d, capabilityId) ?? 0) + delta / scale
				const min = typeof cap.min === 'number' ? cap.min : scale === 100 ? 0 : -Infinity
				const max = typeof cap.max === 'number' ? cap.max : scale === 100 ? 1 : Infinity
				value = Math.min(max, Math.max(min, value))
				const step = typeof cap.step === 'number' && cap.step > 0 ? cap.step : scale === 100 ? 0.01 : 0
				if (step) value = Math.round(value / step) * step
				await self.setCapability(d.id, capabilityId, Number(value.toFixed(4)))
			},
		},

		flow_trigger: {
			name: 'Flow: start',
			options: [
				{ type: 'dropdown', id: 'flow', label: 'Flow', choices: ch.flows, default: first(ch.flows), allowCustom: true },
			],
			callback: async ({ options }) => {
				const value = String(options.flow)
				const [kind, id] = value.includes(':') ? value.split(':') : ['flow', value]
				const advanced = kind === 'advanced' || (!self.flows[id] && Boolean(self.advancedFlows[id]))
				const flow = (advanced ? self.advancedFlows : self.flows)[id]
				if (!flow) throw new Error(`Flow "${value}" not found. Pick it again in the action.`)
				await self.requireClient().triggerFlow(id, advanced)
			},
		},

		mood_set: {
			name: 'Mood: set',
			options: [
				{ type: 'dropdown', id: 'mood', label: 'Mood', choices: ch.moods, default: first(ch.moods), allowCustom: true },
			],
			callback: async ({ options }) => {
				if (!self.moods[String(options.mood)]) throw new Error('Mood not found. Pick it again in the action.')
				await self.requireClient().setMood(String(options.mood))
			},
		},

		variable_set: {
			name: 'Homey variable: set',
			options: [
				{
					type: 'dropdown',
					id: 'variable',
					label: 'Variable',
					choices: ch.variables,
					default: first(ch.variables),
					allowCustom: true,
				},
				{ type: 'textinput', id: 'value', label: 'Value', default: '' },
			],
			callback: async ({ options }) => {
				const v = self.variables[String(options.variable)]
				if (!v) throw new Error('Homey variable not found. Pick it again in the action.')
				await self.requireClient().setVariable(v.id, parseValue(String(options.value), v.type))
			},
		},
	}
}
