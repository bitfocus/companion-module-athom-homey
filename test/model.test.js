import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildBaseUrl } from '../src/homey.js'
import { buildModel, displayValue, parseValue, rgbToHsv, slug } from '../src/model.js'

const zones = {
	home: { id: 'home', name: 'Home', parent: null },
	floor: { id: 'floor', name: 'First floor', parent: 'home' },
	office: { id: 'office', name: 'Office', parent: 'floor' },
	living: { id: 'living', name: 'Living room', parent: 'home' },
}
const devices = {
	a: {
		id: 'aaaa1111',
		name: 'Desk lamp + fan',
		zone: 'office',
		capabilities: ['onoff'],
		capabilitiesObj: { onoff: { value: true } },
	},
	b: {
		id: 'bbbb2222',
		name: 'Ceiling light',
		zone: 'living',
		capabilities: ['onoff', 'dim'],
		capabilitiesObj: { dim: { value: 0.42 } },
	},
	c: { id: 'cccc3333', name: 'Ceiling light', zone: 'living', capabilities: ['onoff'], capabilitiesObj: {} },
}

test('slug transliterates Norwegian letters', () => {
	assert.equal(slug('Kjøkken Lys'), 'kjokken_lys')
	assert.equal(slug('Desk lamp + fan'), 'desk_lamp_fan')
	assert.equal(slug('Bad ÆØÅ'), 'bad_aeoa')
	assert.equal(slug(''), 'x')
})

test('zone filter includes child zones', () => {
	const m = buildModel(devices, zones, { zones: 'First floor' })
	assert.deepEqual(
		m.list.map((e) => e.device.name),
		['Desk lamp + fan'],
	)
	assert.equal(buildModel(devices, zones, {}).list.length, 3)
})

test('variable ids are unique and stable', () => {
	const m = buildModel(devices, zones, {})
	assert.equal(m.variableId('aaaa1111', 'onoff'), 'office_desk_lamp_fan_onoff')
	const ids = new Set([m.prefixes.get('bbbb2222'), m.prefixes.get('cccc3333')])
	assert.equal(ids.size, 2)
})

test('display and parse values', () => {
	assert.equal(displayValue('dim', { value: 0.42 }), 42)
	assert.equal(displayValue('measure_temperature', { value: 21.456, decimals: 1 }), 21.5)
	assert.equal(displayValue('onoff', { value: null }), undefined)
	assert.equal(parseValue('på', 'boolean'), true)
	assert.equal(parseValue('false', 'boolean'), false)
	assert.throws(() => parseValue('maybe', 'boolean'))
	assert.equal(parseValue('50', 'number', 'dim'), 0.5)
	assert.equal(parseValue('21,5', 'number', 'target_temperature'), 21.5)
	assert.equal(parseValue('up', 'enum'), 'up')
})

test('base URL', () => {
	assert.equal(buildBaseUrl({ connection: 'local', host: '192.168.1.50' }), 'http://192.168.1.50')
	assert.equal(buildBaseUrl({ connection: 'local', host: 'https://homey.local:443/x' }), 'https://homey.local')
	assert.equal(buildBaseUrl({ connection: 'cloud', homeyId: 'abc' }), 'https://abc.connect.athom.com')
	assert.equal(buildBaseUrl({ connection: 'cloud', homeyId: '' }), '')
	assert.equal(buildBaseUrl({ connection: 'local', host: '' }), '')
})

test('rgb to hsv', () => {
	const red = rgbToHsv(0xff0000)
	assert.equal(red.h, 0)
	assert.equal(red.s, 1)
	const blue = rgbToHsv(0x0000ff)
	assert.ok(Math.abs(blue.h - 2 / 3) < 1e-9)
})

test('capability filter modes', async () => {
	const { capabilityFilter } = await import('../src/model.js')
	const control = capabilityFilter({})
	assert.ok(control('onoff'))
	assert.ok(control('alarm_motion'))
	assert.ok(control('measure_temperature.inside'))
	assert.ok(!control('measure_power'))
	assert.ok(capabilityFilter({ variableCapabilities: 'all' })('meter_power'))
	assert.ok(!capabilityFilter({ variableCapabilities: 'none' })('onoff'))
	const custom = capabilityFilter({ variableCapabilities: 'custom', customCapabilities: 'onoff, measure_*' })
	assert.ok(custom('measure_power') && custom('onoff') && !custom('dim'))
})

test('id-based variable names and exposure', () => {
	const m = buildModel(devices, zones, { naming: 'id' })
	assert.equal(m.variableId('aaaa1111', 'onoff'), 'dev_aaaa1111_onoff')
	const none = buildModel(devices, zones, { variableCapabilities: 'none' })
	assert.equal(none.variableId('aaaa1111', 'onoff'), undefined)
})

test('preset text fits the button without splitting words', async () => {
	const { fitText } = await import('../src/presets.js')
	assert.deepEqual(fitText('Lamp', ['$(homey:x)%']), { text: 'Lamp\\n$(homey:x)%', size: 18 })
	const long = fitText('Dishwasher finished')
	assert.equal(long.text, 'Dishwasher\\nfinished')
	for (const name of ['GARAGE DOOR', 'KJØKKENVIFTE', 'Zigbee Smart Plug Outdoor']) {
		for (const line of fitText(name).text.split('\\n')) assert.ok(name.includes(line.replace('…', '')))
	}
})

test('sub-capabilities use the percent scale of their base', async () => {
	const { isPercent } = await import('../src/model.js')
	assert.ok(isPercent('dim.output2'))
	assert.equal(displayValue('dim.output2', { value: 0.42 }), 42)
	assert.equal(parseValue('50', 'number', 'dim.output2'), 0.5)
	assert.ok(!isPercent('measure_power'))
})

test('Homey variables with clashing names get separate ids', async () => {
	const { logicVariableId } = await import('../src/variables.js')
	const all = { a: { id: 'aaa111', name: 'Score' }, b: { id: 'bbb222', name: 'score!' } }
	assert.equal(logicVariableId(all.a, all), 'var_score')
	assert.equal(logicVariableId(all.b, all), 'var_score_bbb222')
})

test('compare values, including "is one of"', async () => {
	const { compareValue } = await import('../src/feedbacks.js')
	assert.ok(compareValue(42, 'gte', '40'))
	assert.ok(compareValue(21.5, 'eq', '21,5'))
	assert.ok(compareValue('heat', 'in', 'cool, Heat ,auto'))
	assert.ok(!compareValue('off', 'in', 'heat, auto'))
	assert.ok(compareValue(50, 'in', '25, 50, 75'))
	assert.ok(compareValue(true, 'in', 'true'))
	assert.ok(!compareValue('heat', 'in', ''))
	assert.ok(!compareValue(undefined, 'ne', 'x'))
	assert.ok(compareValue('on', 'ne', 'off'))
})

test('match all, any or none over several devices', async () => {
	const { matchDevices } = await import('../src/feedbacks.js')
	const on = { a: true, b: false }
	const test = (id) => on[id] === true
	assert.ok(!matchDevices(['a', 'b'], 'all', test))
	assert.ok(matchDevices(['a', 'b'], 'any', test))
	assert.ok(!matchDevices(['a', 'b'], 'none', test))
	assert.ok(matchDevices(['b'], 'none', test))
	assert.ok(!matchDevices([], 'all', test))
	assert.ok(!matchDevices([], 'none', test))
})
