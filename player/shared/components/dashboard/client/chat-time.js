// A run is consecutive messages from one person, on one local calendar day.
// Keep the server's cursor order even when two timestamps are identical.
const interval = 5 * 60 * 1000
const formats = new Map()
/** @param {boolean | string} ar the language, or whether it is Arabic */
function clock(ar) {
  const language = typeof ar === 'string' ? ar : ar ? 'ar' : 'en'
  if (!formats.has(language))
    formats.set(language, {
      time: new Intl.DateTimeFormat(language, { hour: 'numeric', minute: '2-digit' }),
      day: new Intl.DateTimeFormat(language, { weekday: 'short', day: 'numeric', month: 'short' }),
      date: new Intl.DateTimeFormat(language, { day: 'numeric', month: 'short', year: 'numeric' }),
      near: new Intl.RelativeTimeFormat(language, { numeric: 'auto' }),
      full: new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' }),
    })
  return formats.get(language)
}

const capital = (/** @type {string} */ text) => text.charAt(0).toUpperCase() + text.slice(1)

/**
 * @param {{sender_id: string, created_at: string, removed?: boolean, reply?: unknown, media_type?: string | null}[]} messages
 * @param {boolean | string} ar
 */
export function chatTimes(messages, ar, now = new Date()) {
  const format = clock(ar)
  const today = now.toDateString()
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).toDateString()
  let previousDay = ''
  let previousTime = 0
  return messages.map((message, index) => {
    const date = new Date(message.created_at)
    const day = date.toDateString()
    const previous = messages[index - 1]
    const elapsed = date.getTime() - previousTime
    const continued =
      day === previousDay &&
      previous?.sender_id === message.sender_id &&
      elapsed >= 0 &&
      elapsed < interval &&
      !previous.removed &&
      !message.removed &&
      !message.reply &&
      message.media_type !== 'story'
    const heading =
      day === previousDay
        ? ''
        : day === today
          ? capital(format.near.format(0, 'day'))
          : day === yesterday
            ? capital(format.near.format(-1, 'day'))
            : (date.getFullYear() === now.getFullYear() ? format.day : format.date).format(date)
    previousDay = day
    previousTime = date.getTime()
    return { continued, heading, time: format.time.format(date), title: format.full.format(date) }
  })
}
