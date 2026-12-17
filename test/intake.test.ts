import {it, expect} from 'vitest'
import {intake} from '../src/lib/intake'

const fields = {title: 'Track decisions', summary: 'Save the correction', given: 'A review', when: 'Rejected',
  then: 'Offer a decision', expected: 'The correction is editable', id: 'CYRA-1439', item: 'decision'}

it('keeps one source per commitment independent of wording', () => {
  const sources = ['gmail', 'calendar', 'plaud'].map(provider => {
    const draft = intake(JSON.stringify({...fields, provider}))
    expect(draft.description).toContain(draft.source)
    expect(intake(JSON.stringify({...fields, provider, title: 'Revised'})).source).toBe(draft.source)
    return draft.source
  })
  expect(new Set(sources).size).toBe(3)
})

it('rejects raw content, missing outcomes and unknown sources', () => {
  for (const extra of [{transcript: ''}, {expected: ''}, {provider: 'other'}, {id: 'https://example.org'}])
    expect(() => intake(JSON.stringify({...fields, provider: 'gmail', ...extra}))).toThrow()
  expect(() => intake('{')).toThrow()
})

import {checkPage, marker} from '../src/lib/proposal'

it('stops only on an exact source marker or the final page', () => {
  const tag = marker('gmail:CYRA-1439:decision')
  const meta = {total_pages: 2}
  const data = [{code: 'CYRA-1439', description: 'Text\n' + tag}]
  expect(checkPage({data, meta}, tag, 1).code).toBe('CYRA-1439')
  expect(checkPage({data, meta}, marker('other'), 1).more).toBe(true)
  expect(checkPage({data: [], meta}, tag, 2).more).toBe(false)
  expect(() => checkPage({data: []}, tag, 1)).toThrow()
  expect(() => checkPage({data: [], meta: {total_pages: -1}}, tag, 1)).toThrow()
})

it('rejects invalid shapes and limits each field before submission', () => {
  for (const data of [null, 1, [], {...fields, provider: 'gmail', item: 'bad slug'},
    {...fields, provider: 'calendar', title: 'x'.repeat(241)},
    {...fields, provider: 'plaud', summary: 'x'.repeat(1001)},
    {...fields, provider: 'gmail', expected: 'first\nsecond'}]) {
    expect(() => intake(JSON.stringify(data))).toThrow()
  }
  expect(intake(JSON.stringify({...fields, provider: 'gmail', summary: 'x'.repeat(1000)})).title).toBe(fields.title)
})

it('does not match an empty description and accepts an empty ticket collection', () => {
  expect(checkPage({data: [{code: 'CYRA-1439'}], meta: {total_pages: 1}}, marker('other'), 1)).toEqual({more: false})
  expect(checkPage({data: [], meta: {total_pages: 0}}, marker('other'), 1)).toEqual({more: false})
})
