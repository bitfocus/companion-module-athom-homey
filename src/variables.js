import { capabilityTitle, slug } from './model.js'

/**
 * Variable definitions: one per capability of every device in the zone filter,
 * one per Homey logic variable, plus connection info.
 * @param {import('./main.js').default} self
 */
export function getVariableDefinitions(self) {
	/** @type {Record<string, { name: string }>} */
	const defs = {
		connected: { name: 'Realtime connection to Homey (true/false)' },
		homey_name: { name: 'Homey name' },
	}
	for (const { device } of self.model.list) {
		const label = self.model.label(device)
		for (const capabilityId of device.capabilities ?? []) {
			const id = self.model.variableId(device.id, capabilityId)
			if (id) defs[id] = { name: `${label}: ${capabilityTitle(capabilityId, device.capabilitiesObj?.[capabilityId])}` }
		}
	}
	for (const v of Object.values(self.variables))
		defs[logicVariableId(v, self.variables)] = { name: `Homey variable: ${v.name}` }
	return defs
}

/**
 * Variable id for a Homey logic variable: `var_<name>`, with part of the Homey id added when
 * two variables would get the same name ("Score" and "score!").
 * @param {any} v Homey logic variable
 * @param {Record<string, any>} [all] every Homey variable, to detect name clashes
 */
export function logicVariableId(v, all) {
	const base = `var_${slug(v.name)}`
	if (!all) return base
	const clash = Object.values(all).some((o) => o.id !== v.id && slug(o.name) === slug(v.name) && o.id < v.id)
	return clash ? `${base}_${slug(v.id).slice(0, 6)}` : base
}

/** @param {import('./main.js').default} self */
export function logicVariableValues(self) {
	/** @type {Record<string, string | number | boolean | undefined>} */
	const values = {}
	for (const v of Object.values(self.variables)) values[logicVariableId(v, self.variables)] = v.value ?? undefined
	return values
}
