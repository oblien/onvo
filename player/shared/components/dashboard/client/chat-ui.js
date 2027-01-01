// Shared by the React inbox and the small standalone player. No account,
// transport, game, or thread state is needed by these controls.
export const chatReactions = ['❤️', '😂', '🔥', '👏', '👍', '😮']

export function bubbleProps(mine, continued, continues) {
  return {
    className: mine ? 'mail-message mine' : 'mail-message',
    'data-continued': continued || undefined,
    'data-continues': continues || undefined,
  }
}

/** @param {HTMLTextAreaElement | null} field */
export function fitChatField(field) {
  if (!field) return
  field.style.height = 'auto'
  if (field.value) field.style.height = field.scrollHeight + 'px'
}

// Both renderers call this after dismissing their own overlays/mention menus.
export function submitChatKey(event) {
  if (event.key !== 'Enter' || event.shiftKey || event.defaultPrevented ||
      event.isComposing || event.nativeEvent?.isComposing) return
  event.preventDefault()
  event.currentTarget.form?.requestSubmit()
}
