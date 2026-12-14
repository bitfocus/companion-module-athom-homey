/**
 * 0.1.x stored device and capability in one option, "deviceId/capabilityId".
 * 0.2.0 has a device option and a capability option.
 * @type {import('@companion-module/base').CompanionStaticUpgradeScript<any>}
 */
function splitDeviceCapability(_context, props) {
	const result = { updatedConfig: null, updatedActions: [], updatedFeedbacks: [] }
	const split = (item) => {
		const opt = item.options?.capability
		if (!opt || opt.isExpression || item.options.device !== undefined) return false
		if (typeof opt.value !== 'string' || !opt.value.includes('/')) return false
		const [device, capability] = opt.value.split('/')
		item.options.device = { value: device, isExpression: false }
		item.options.capability = { value: capability, isExpression: false }
		return true
	}
	for (const action of props.actions) {
		if (action.actionId === 'set_capability' && split(action)) result.updatedActions.push(action)
	}
	for (const feedback of props.feedbacks) {
		if (feedback.feedbackId === 'capability_compare' && split(feedback)) result.updatedFeedbacks.push(feedback)
	}
	return result
}

/** @type {import('@companion-module/base').CompanionStaticUpgradeScript<any>[]} */
export const UpgradeScripts = [splitDeviceCapability]
