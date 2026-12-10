import { fetchUser } from '@/api'
export const greet = async (id) => `hello ${(await fetchUser(id)).name}`
