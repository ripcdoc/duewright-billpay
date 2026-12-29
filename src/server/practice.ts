import Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import type { Db } from './db.ts';

/** What would reach beyond the practice copy, or makes no sense inside it. */
const NOT_IN_PRACTICE = /^\/api\/(setup$|login|logout|people|password|two-step|backup|restore|export|calendar|email|import|sample|update)/;

/**
 * Practice runs the real app on a throwaway copy of the database held in memory.
 * Requests never reach the real one, so practicing cannot change it.
 */
export function practiceRooms(db: Db, build: (copy: Db) => FastifyInstance) {
  const rooms = new Map<string, FastifyInstance>();
  // Only forgotten, not closed: a request may still be using it. Its memory is freed once nothing does.
  const stop = (personId: string) => { rooms.delete(personId); };
  return {
    stop,
    start(personId: string) {
      stop(personId);
      const bytes = db.serialize();
      // An in-memory database cannot use write-ahead logging, so mark the copy as an ordinary file.
      bytes[18] = bytes[19] = 1;
      const copy: Db = new Database(bytes);
      copy.pragma('foreign_keys = ON');
      // A real session that is open now is left alone. Practice moves on to the next month.
      copy.prepare("UPDATE sessions SET status = 'completed' WHERE status = 'active'").run();
      rooms.set(personId, build(copy));
    },
    get: (personId: string) => rooms.get(personId),
    allows: (url: string) => !NOT_IN_PRACTICE.test(url),
  };
}
