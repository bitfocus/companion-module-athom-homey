/** @returns {import('@companion-module/base').SomeCompanionConfigField[]} */
export function getConfigFields() {
	return [
		{
			type: 'static-text',
			id: 'info',
			label: 'Homey Pro',
			width: 12,
			value:
				'Create an API key in the Homey web app (my.homey.app → Settings → API Keys). Give it the rights to view and control devices, view zones, view and start flows, view and set moods, and view and edit variables.',
		},
		{
			type: 'dropdown',
			id: 'connection',
			label: 'Connect via',
			width: 6,
			default: 'local',
			choices: [
				{ id: 'local', label: 'Local network (recommended)' },
				{ id: 'cloud', label: 'Homey cloud (connect.athom.com)' },
			],
		},
		{
			type: 'textinput',
			id: 'host',
			label: 'Homey IP address or hostname',
			width: 6,
			default: '',
			tooltip:
				'The address of the Homey Pro on your network, for example 192.168.1.50. Give it a fixed IP in your router.',
			isVisibleExpression: `$(options:connection) == 'local'`,
		},
		{
			type: 'textinput',
			id: 'homeyId',
			label: 'Homey ID',
			width: 6,
			default: '',
			tooltip:
				'The 24-character id in the Homey web app address: my.homey.app/homeys/<id>/… Needed for the cloud connection. Filled in automatically after the first local connection.',
		},
		{
			type: 'secret-text',
			id: 'apiKey',
			label: 'API key',
			width: 12,
			default: '',
		},
		{
			type: 'textinput',
			id: 'zones',
			label: 'Only these zones (comma separated, empty = all)',
			width: 12,
			default: '',
			tooltip:
				'Limits devices, their variables and presets to these zones and the zones inside them, for example "Kitchen, Living room". Flows, moods and Homey variables are not filtered.',
		},
		{
			type: 'dropdown',
			id: 'variableCapabilities',
			label: 'Variables for',
			width: 6,
			default: 'control',
			choices: [
				{ id: 'control', label: 'Control and status (on/off, dim, light, temperature, volume, alarms…)' },
				{ id: 'all', label: 'All capabilities (includes power and energy meters)' },
				{ id: 'custom', label: 'Only the capabilities listed below' },
				{ id: 'none', label: 'None' },
			],
			tooltip:
				'Each exposed capability of each device becomes a variable. Large homes produce thousands with "All". Actions and feedbacks work on every capability whatever you choose here.',
		},
		{
			type: 'dropdown',
			id: 'naming',
			label: 'Variable names',
			width: 6,
			default: 'name',
			choices: [
				{ id: 'name', label: 'Zone and device name (kitchen_ceiling_light_onoff)' },
				{ id: 'id', label: 'Device id, unchanged on rename (dev_3a63e8da_onoff)' },
			],
		},
		{
			type: 'textinput',
			id: 'customCapabilities',
			label: 'Capabilities (comma separated, * at the end matches a prefix)',
			width: 12,
			default: 'onoff, dim, measure_temperature, alarm_*',
			isVisibleExpression: `$(options:variableCapabilities) == 'custom'`,
		},
		{
			type: 'checkbox',
			id: 'realtime',
			label: 'Realtime updates',
			width: 4,
			default: true,
			tooltip: 'Homey pushes every change at once. Turn off only if your network blocks it; the module then polls.',
		},
		{
			type: 'number',
			id: 'pollInterval',
			label: 'Poll interval when realtime is off or lost (ms, 0 = never)',
			width: 8,
			default: 5000,
			min: 0,
			max: 600000,
			clampValues: true,
		},
	]
}
