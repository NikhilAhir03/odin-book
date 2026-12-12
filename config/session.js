import { PrismaSessionStore } from '@quixo3/prisma-session-store';
import { prisma } from '../lib/prisma.js';

// Keeps login sessions in the database, so they survive server restarts
export const sessionStore = new PrismaSessionStore(prisma, {
  checkPeriod: 2 * 60 * 1000, // remove expired sessions every two minutes
  dbRecordIdIsSessionId: true,
  dbRecordIdFunction: undefined,
});
