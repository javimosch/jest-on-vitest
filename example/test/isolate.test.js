let api, greet
beforeEach(() => {
  jest.resetModules()
  jest.doMock('@/api', () => ({ fetchUser: jest.fn() }))
  jest.isolateModules(() => {
    api = require('@/api')
    greet = require('@/greet').greet
  })
})

test('doMock + isolateModules share one mock', async () => {
  api.fetchUser.mockResolvedValue({ name: 'fresh' })
  expect(await greet(3)).toBe('hello fresh')
})

test('arrow implementation used with new', () => {
  const Ctor = jest.fn().mockImplementation(() => ({ ok: true }))
  expect(new Ctor().ok).toBe(true)
})
