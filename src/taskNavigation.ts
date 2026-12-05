// Share the latest navigation intent across columns, sidebar lists and shortcuts.
let navigationRequest = 0

export const beginTaskNavigation = () => ++navigationRequest
export const isCurrentTaskNavigation = (request: number) => request === navigationRequest
