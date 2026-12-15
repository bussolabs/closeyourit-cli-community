/** Keep simple values readable. Encode delimiters and line breaks inside double quotes. */
export function formatEnv(map: Record<string, string>): string {
  return Object.entries(map).map(([name, value]) => {
    const encoded = /[\s#"'\\\x60]/.test(value)
      ? '"' + value.replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('\r', '\\r').replaceAll('\n', '\\n') + '"'
      : value
    return name + '=' + encoded
  }).join('\n')
}

const escapes: Record<string, string> = {n: '\n', r: '\r', '"': '"', '\\': '\\'}

/** Read the entire input before posting anything. A malformed quote must not expose the input in an error. */
export function parseEnv(text: string): Array<{name: string; value: string}> {
  const entries = []
  const lines = text.split('\n')
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index].trimStart()
    const eq = line.indexOf('=')
    if (line.startsWith('#') || eq === -1) continue
    const name = line.slice(0, eq).replace(/^export[ \t]+/, '').trim()
    const rest = line.slice(eq + 1).trimStart()
    const quote = rest[0]
    if (quote !== '"' && quote !== "'" && quote !== '\x60') {
      entries.push({name, value: rest.split('#', 1)[0].trimEnd()})
      continue
    }

    const start = index + 1
    let row = rest.slice(1)
    let value = ''
    while (true) {
      let i = 0
      for (; i < row.length && row[i] !== quote; i++) {
        const next = row[i + 1]
        if (quote === '"' && row[i] === '\\' && Object.hasOwn(escapes, next)) {
          value += escapes[next]
          i++
        } else {
          value += row[i]
        }
      }

      if (i < row.length) {
        const tail = row.slice(i + 1).trimStart()
        if (tail && !tail.startsWith('#')) throw new Error('Invalid quoted value on line ' + start)
        break
      }

      if (++index >= lines.length) throw new Error('Invalid quoted value on line ' + start)
      row = lines[index]
      value += '\n'
    }
    entries.push({name, value})
  }
  return entries
}
