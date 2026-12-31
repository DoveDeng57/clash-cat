import { expect, it } from 'vitest'
import { calculateSiderWidth } from './sider'

it('snaps the sidebar width to its narrow, minimum, and maximum thresholds', () => {
  expect(calculateSiderWidth(100, 60)).toBe(60)
  expect(calculateSiderWidth(150, 60)).toBe(60)
  expect(calculateSiderWidth(151, 60)).toBe(250)
  expect(calculateSiderWidth(250, 60)).toBe(250)
  expect(calculateSiderWidth(251, 60)).toBe(251)
  expect(calculateSiderWidth(151, 70)).toBe(250)
  expect(calculateSiderWidth(400, 60)).toBe(400)
  expect(calculateSiderWidth(600, 60)).toBe(400)
})
