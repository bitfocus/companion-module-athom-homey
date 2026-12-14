import { combineRgb } from '@companion-module/base'
import { hasCapability, slug } from './model.js'

const WHITE = combineRgb(255, 255, 255)
const BLACK = combineRgb(0, 0, 0)
const GREEN = combineRgb(0, 153, 51)
const GREY = combineRgb(102, 102, 102)
const BLUE = combineRgb(0, 70, 140)
const RED = combineRgb(180, 30, 30)

/**
 * Approximate text metrics for a 72×72 button: characters per line and lines that fit at a size.
 * Variables in a line count as four characters (a typical value such as "55" or "21.5").
 */
const SIZES = [18, 14, 12, 10]
const charsFor = (size) => Math.floor(68 / (size * 0.58))
const linesFor = (size) => Math.floor(64 / (size * 1.15))
const visibleLength = (line) => line.replace(/\$\([^)]*\)/g, 'xxxx').length

/**
 * Greedy word wrap; returns null when a word is longer than a line.
 * @param {string} text
 * @param {number} width
 */
function wrap(text, width) {
	const lines = []
	let line = ''
	for (const word of text.split(/\s+/).filter(Boolean)) {
		if (word.length > width) return null
		if (!line) line = word
		else if (line.length + 1 + word.length <= width) line += ` ${word}`
		else {
			lines.push(line)
			line = word
		}
	}
	if (line) lines.push(line)
	return lines
}

/**
 * Picks the largest text size at which the name, wrapped at spaces, and the extra lines fit the
 * button, and breaks the lines itself so no word is split in the middle.
 * @param {string} name
 * @param {string[]} [extra] further lines, may contain variables
 * @returns {{ text: string, size: number }}
 */
export function fitText(rawName, extra = []) {
	// A name is shown as text, never read as a variable reference.
	const name = String(rawName).replace(/\$\(/g, '$ (')
	for (const size of SIZES) {
		const width = charsFor(size)
		if (extra.some((l) => visibleLength(l) > width)) continue
		const lines = wrap(name, width)
		if (lines && lines.length + extra.length <= linesFor(size)) return { text: [...lines, ...extra].join('\\n'), size }
	}
	const size = SIZES[SIZES.length - 1]
	const width = charsFor(size)
	const room = Math.max(1, linesFor(size) - extra.length)
	const words = name.split(/\s+/).map((w) => (w.length > width ? `${w.slice(0, width - 1)}…` : w))
	const lines = (wrap(words.join(' '), width) ?? [name.slice(0, width)]).slice(0, room)
	return { text: [...lines, ...extra].join('\\n'), size }
}

/**
 * One section per zone with a toggle for every switchable device and dim buttons for dimmers,
 * then sections for flows and moods.
 * @param {import('./main.js').default} self
 */
export function getPresets(self) {
	/** @type {import('@companion-module/base').CompanionPresetSection[]} */
	const structure = []
	/** @type {Record<string, any>} */
	const presets = {}
	const label = self.label

	/** @type {Map<string, { name: string, ids: string[] }>} zone id → section */
	const byZone = new Map()
	for (const { device, zoneName } of self.model.list) {
		const zoneKey = String(device.zone ?? 'none')
		const ids = byZone.get(zoneKey)?.ids ?? []
		const prefix = self.model.prefixes.get(device.id)
		/** Variable reference for a capability the device has and the module exposes, else undefined. */
		const ref = (capabilityId) => {
			if (!hasCapability(device, capabilityId)) return undefined
			const id = self.model.variableId(device.id, capabilityId)
			return id ? `$(${label}:${id})` : undefined
		}
		const unavailable = {
			feedbackId: 'device_available',
			options: { device: device.id },
			style: { bgcolor: GREY, color: WHITE },
		}

		if (hasCapability(device, 'onoff')) {
			const id = `toggle_${prefix}`
			const dim = ref('dim')
			presets[id] = {
				type: 'simple',
				name: `${device.name}: toggle`,
				style: { ...fitText(device.name, dim ? [`${dim}%`] : []), color: WHITE, bgcolor: BLACK },
				steps: [{ down: [{ actionId: 'onoff', options: { device: device.id, state: 'toggle' } }], up: [] }],
				feedbacks: [
					{ feedbackId: 'device_on', options: { device: device.id }, style: { bgcolor: GREEN, color: WHITE } },
					unavailable,
				],
			}
			ids.push(id)
		}
		if (hasCapability(device, 'dim')) {
			for (const [dir, sign] of [
				['up', '+'],
				['down', '−'],
			]) {
				const id = `dim_${dir}_${prefix}`
				presets[id] = {
					type: 'simple',
					name: `${device.name}: dim ${dir}`,
					style: { ...fitText(device.name, [`${sign}10%`]), color: WHITE, bgcolor: BLUE },
					steps: [{ down: [{ actionId: 'dim', options: { device: device.id, mode: dir, value: 10 } }], up: [] }],
					feedbacks: [unavailable],
				}
				ids.push(id)
			}
		}
		const adjust = (capabilityId, delta) => ({
			actionId: 'adjust_capability',
			options: { device: device.id, capability: capabilityId, delta },
		})
		const toggle = { actionId: 'onoff', options: { device: device.id, state: 'toggle' } }

		// Encoder presets: turning steps the level, pressing toggles. They also work as plain buttons.
		if (hasCapability(device, 'dim')) {
			const id = `encoder_dim_${prefix}`
			const dim = ref('dim')
			presets[id] = {
				type: 'simple',
				name: `${device.name}: dim (encoder)`,
				keywords: ['encoder', 'dial', 'knob', 'dim'],
				style: { ...fitText(device.name, [dim ? `${dim}%` : '±2%']), color: WHITE, bgcolor: BLACK },
				steps: [
					{
						down: hasCapability(device, 'onoff') ? [toggle] : [],
						up: [],
						rotate_left: [{ actionId: 'dim', options: { device: device.id, mode: 'down', value: 2 } }],
						rotate_right: [{ actionId: 'dim', options: { device: device.id, mode: 'up', value: 2 } }],
					},
				],
				feedbacks: [
					...(hasCapability(device, 'onoff')
						? [{ feedbackId: 'device_on', options: { device: device.id }, style: { bgcolor: GREEN, color: WHITE } }]
						: []),
					unavailable,
				],
			}
			ids.push(id)
		}
		if (hasCapability(device, 'volume_set')) {
			const id = `encoder_volume_${prefix}`
			const volume = ref('volume_set')
			const mute = hasCapability(device, 'volume_mute')
			presets[id] = {
				type: 'simple',
				name: `${device.name}: volume (encoder)`,
				keywords: ['encoder', 'dial', 'knob', 'volume'],
				style: { ...fitText(device.name, [volume ? `Vol ${volume}%` : 'Vol ±2%']), color: WHITE, bgcolor: BLACK },
				steps: [
					{
						down: mute
							? [
									{
										actionId: 'set_capability',
										options: { device: device.id, capability: 'volume_mute', value: 'toggle' },
									},
								]
							: [],
						up: [],
						rotate_left: [adjust('volume_set', -2)],
						rotate_right: [adjust('volume_set', 2)],
					},
				],
				feedbacks: [
					...(mute
						? [
								{
									feedbackId: 'capability_compare',
									options: { device: device.id, capability: 'volume_mute', operator: 'eq', value: 'true' },
									style: { bgcolor: RED, color: WHITE },
								},
							]
						: []),
					unavailable,
				],
			}
			ids.push(id)
		}
		if (hasCapability(device, 'windowcoverings_set')) {
			const id = `encoder_curtain_${prefix}`
			const position = ref('windowcoverings_set')
			presets[id] = {
				type: 'simple',
				name: `${device.name}: position (encoder)`,
				keywords: ['encoder', 'dial', 'knob', 'curtain', 'blind'],
				style: { ...fitText(device.name, [position ? `${position}%` : '±5%']), color: WHITE, bgcolor: BLACK },
				steps: [
					{
						down: [],
						up: [],
						rotate_left: [adjust('windowcoverings_set', -5)],
						rotate_right: [adjust('windowcoverings_set', 5)],
					},
				],
				feedbacks: [unavailable],
			}
			ids.push(id)
		}
		if (hasCapability(device, 'target_temperature')) {
			const id = `temp_${prefix}`
			const target = ref('target_temperature')
			const measured = ref('measure_temperature')
			const extra = [target ? `→${target}°` : '±0.5°', ...(measured ? [`${measured}°`] : [])]
			const step = (mode) => ({ actionId: 'target_temperature', options: { device: device.id, mode, value: 0.5 } })
			presets[id] = {
				type: 'simple',
				name: `${device.name}: temperature (press or encoder)`,
				keywords: ['encoder', 'dial', 'knob', 'thermostat'],
				style: { ...fitText(device.name, extra), color: WHITE, bgcolor: BLACK },
				steps: [{ down: [step('up')], up: [], rotate_left: [step('down')], rotate_right: [step('up')] }],
				feedbacks: [unavailable],
			}
			ids.push(id)
		}
		if (ids.length) byZone.set(zoneKey, { name: zoneName || 'Homey', ids })
	}
	const nameCount = new Map()
	for (const { name } of byZone.values()) nameCount.set(name, (nameCount.get(name) ?? 0) + 1)
	for (const [zoneKey, { name, ids }] of byZone) {
		// Two zones with the same name ("Living room" on two floors) are told apart by their parent zone.
		const parent = self.zones[self.zones[zoneKey]?.parent]?.name
		const label = nameCount.get(name) > 1 && parent ? `${parent} › ${name}` : name
		structure.push({ id: `zone_${slug(zoneKey)}`, name: label, definitions: ids })
	}

	const flowIds = []
	for (const [kind, list] of [
		['standard', self.flows],
		['advanced', self.advancedFlows],
	]) {
		for (const flow of Object.values(list)) {
			if (!flow.triggerable) continue
			const id = `flow_${kind}_${flow.id}`
			presets[id] = {
				type: 'simple',
				name: `Flow: ${flow.name}`,
				style: { ...fitText(flow.name), color: WHITE, bgcolor: BLUE },
				steps: [
					{
						down: [
							{
								actionId: 'flow_trigger',
								options: { flow: `${kind === 'advanced' ? 'advanced' : 'flow'}:${flow.id}` },
							},
						],
						up: [],
					},
				],
				feedbacks: [],
			}
			flowIds.push(id)
		}
	}
	if (flowIds.length) structure.push({ id: 'flows', name: 'Flows', definitions: flowIds })

	const moodIds = []
	for (const mood of Object.values(self.moods)) {
		const id = `mood_${mood.id}`
		presets[id] = {
			type: 'simple',
			name: `Mood: ${mood.name}`,
			style: { ...fitText(mood.name), color: WHITE, bgcolor: BLUE },
			steps: [{ down: [{ actionId: 'mood_set', options: { mood: mood.id } }], up: [] }],
			feedbacks: [],
		}
		moodIds.push(id)
	}
	if (moodIds.length) structure.push({ id: 'moods', name: 'Moods', definitions: moodIds })

	return { structure, presets }
}
