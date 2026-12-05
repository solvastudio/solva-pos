/** Joins an async CSV chunk generator into one string without the UTF-8 BOM. */
export async function collectCsv(chunks: AsyncIterable<string>): Promise<string> {
  let out = ''
  for await (const c of chunks) out += c
  return out.charCodeAt(0) === 0xfeff ? out.slice(1) : out
}
