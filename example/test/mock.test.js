import { greet } from '@/greet'
import { fetchUser } from '@/api'

jest.mock('@/api', () => ({ ...jest.requireActual('@/api'), fetchUser: jest.fn() }))

test('hoisted jest.mock with requireActual', async () => {
  fetchUser.mockResolvedValue({ name: 'mocked' })
  expect(await greet(1)).toBe('hello mocked')
  expect(require('@/api').version()).toBe('v1')
})
