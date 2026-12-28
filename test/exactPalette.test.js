import test from 'node:test'
import assert from 'node:assert/strict'
import { exactPalette } from '../src/lib/paletteDisplay.js'

test('a collection palette is used only when all six colours are valid', () => {
  const six = ['#F1ECE4', '#D9C7AE', '#B79C7C', '#8A6F52', '#A9B0A2', '#5E6B5A']
  assert.equal(exactPalette({ palette: six }), true)
  assert.equal(exactPalette({ palette: six.slice(1) }), false)
  assert.equal(exactPalette({ palette: [...six.slice(1), 'beige'] }), false)
  assert.equal(exactPalette(undefined), false)
})
