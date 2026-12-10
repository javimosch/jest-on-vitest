import { greet } from '@/greet'
import { fetchUser } from '@/api'

jest.mock('@/api')

test('automock without a factory', async () => {
  fetchUser.mockResolvedValue({ name: 'auto' })
  expect(await greet(2)).toBe('hello auto')
})
