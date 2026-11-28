/**
 * Refaz a miniatura de todos os corpos (visao de biomas, com fronteiras),
 * a partir do que esta gravado. Nao mexe em revisao nem em dados.
 *
 *   npm run thumbnails
 */
import { createDb } from '../db/client'
import { bodies } from '../db/schema'
import { refreshThumbnail } from '../bodies/repo'
import { env } from '../env'

const { db, sql } = createDb(env.databaseUrl)
try {
  const rows = await db.select({ id: bodies.id, name: bodies.name }).from(bodies)
  for (const row of rows) {
    await refreshThumbnail(db, row.id)
    console.log('> Miniatura refeita: ' + row.name)
  }
} finally {
  await sql.end()
}
