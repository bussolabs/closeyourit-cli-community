import type {Proposal} from './proposal'

const fields = ['provider', 'id', 'item', 'title', 'summary', 'given', 'when', 'then', 'expected']

export function intake(input: string): Proposal {
  let parsed
  try {
    parsed = JSON.parse(input)
  } catch {
    throw new Error('Expected a JSON commitment on stdin')
  }
  if (!parsed || typeof parsed !== 'object' || Object.keys(parsed).some(k => !fields.includes(k)))
    throw new Error('Unexpected intake fields')
  for (const key of fields) {
    const value = parsed[key]
    if (typeof value !== 'string' || !value.trim() || value.length > (key === 'summary' ? 1000 : 240)
      || /[\u0000-\u001f\u007f]/.test(value)) throw new Error('Invalid intake field: ' + key)
    parsed[key] = value.trim()
  }
  const {provider, id, item, title, summary, given, when, then, expected} = parsed
  if (!['gmail', 'plaud', 'calendar'].includes(provider) || !/^[\w.-]+$/.test(id) || !/^[a-z0-9-]+$/.test(item))
    throw new Error('Expected gmail, plaud or calendar, an opaque ID and a stable item slug')
  const source = [provider, id, item].join(':')
  return {source, title, description: summary + '\n\n' + source, given, when, then, expected}
}
