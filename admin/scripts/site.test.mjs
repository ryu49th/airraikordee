import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8')
const css = read('src/styles.css')

test('the shared-account name prompt offers the live sign-out action', () => {
  const main = read('src/main.tsx')
  const prompt = main.slice(main.indexOf('function Who('), main.indexOf('function Workspace('))
  assert.match(prompt, /\{logout && <button type="button"[^>]*onClick=\{logout\}>ออกจากระบบ<\/button>\}/)
  assert.match(main, /<Who\b[^>]*logout=\{logout\}/)
})

test('the auth listener clears the tab operator name when it reports sign-out', () => {
  const main = read('src/main.tsx')
  const listener = main.slice(main.indexOf('onAuthStateChanged(store.auth,'), main.indexOf('}).catch((error)'))
  assert.match(listener, /if \(!user\) sessionStorage\.removeItem\(whoKey\)/)
})

const channel = (value) => {
  const unit = value / 255
  return unit <= 0.03928 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4
}
const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((index) => channel(parseInt(hex.slice(index, index + 2), 16)))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const ratio = (a, b) => {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (high + 0.05) / (low + 0.05)
}
const token = (name) => new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`, 'i').exec(css)?.[1]
const rule = (selector) => {
  const start = css.indexOf('\n' + selector + ' {')
  assert.notEqual(start, -1, selector)
  return css.slice(start, css.indexOf('}', start))
}
const resolved = (value) => value.startsWith('var(') ? token(value.slice(6, -1)) : value
const borderOf = (selector) => resolved(/border: 1px solid (var\(--[a-z]+\)|#[0-9a-f]{6})/i.exec(rule(selector))[1])

const canvas = token('canvas')
const surface = token('surface')
const field = '#101c27'

test('text pairs reach 4.5:1', () => {
  for (const [name, foreground, background] of [
    ['body', '#eef4f7', canvas], ['muted on canvas', token('muted'), canvas], ['muted on surface', token('muted'), surface],
    ['muted on field', token('muted'), field], ['placeholder', '#a1b4c4', field], ['accent on surface', token('green'), surface],
    ['error', '#ffb4b1', surface], ['warning', '#ffd28e', '#302a24'],
  ]) assert.ok(ratio(foreground, background) >= 4.5, `${name}: ${ratio(foreground, background).toFixed(2)}`)
})

test('control borders reach 3:1 against the field and its surroundings', () => {
  for (const selector of ['.gate-form input, .operation input:not([type=checkbox]), .operation select', '.search', '.secondary']) {
    const border = borderOf(selector)
    for (const background of [field, surface, canvas]) {
      assert.ok(ratio(border, background) >= 3, `${selector} on ${background}: ${ratio(border, background).toFixed(2)}`)
    }
  }
})

test('the focus ring reaches 3:1 on every surface', () => {
  assert.match(css, /outline: 2px solid var\(--green\)/)
  for (const background of [field, surface, canvas]) assert.ok(ratio(token('green'), background) >= 3)
})

test('the site serves its icons and answers a missing file with 404, not the app', () => {
  const html = read('index.html')
  for (const link of ['rel="icon" type="image/svg+xml" href="/icon.svg"', 'sizes="32x32" href="/favicon-32.png"',
    'sizes="16x16" href="/favicon-16.png"', 'rel="apple-touch-icon" href="/apple-touch-icon-180.png"', 'name="theme-color"']) {
    assert.ok(html.includes(link), link)
  }
  assert.match(html, /<title>AirRaiKorDee Admin<\/title>/)
  for (const file of ['icon.svg', 'favicon-32.png', 'favicon-16.png', 'favicon.ico', 'apple-touch-icon-180.png', 'icon-192.png']) {
    assert.ok(existsSync(new URL('../public/' + file, import.meta.url)), file)
  }
  const { rewrites } = JSON.parse(read('firebase.json')).hosting
  assert.deepEqual(rewrites, [{ source: '/**/!(*.*)', destination: '/index.html' }])
})
