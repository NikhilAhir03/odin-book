import passport from 'passport';
import { Strategy as LocalStrategy } from 'passport-local';
import bcrypt from 'bcryptjs';
import * as db from '../db/queries.js';

// Compared against when the username doesn't exist, so a failed login
// takes the same time whether or not the account is real.
const DUMMY_HASH = bcrypt.hashSync('this-is-not-a-real-password', 10);

passport.use(
  new LocalStrategy(async (username, password, done) => {
    try {
      const user = await db.getUserByUsername(username);
      const match = await bcrypt.compare(password, user ? user.passwordHash : DUMMY_HASH);
      if (!user || !match) {
        return done(null, false, { message: 'Incorrect username or password.' });
      }
      return done(null, { id: user.id });
    } catch (err) {
      return done(err);
    }
  }),
);

passport.serializeUser((user, done) => {
  done(null, user.id);
});

passport.deserializeUser(async (id, done) => {
  try {
    const user = await db.getUserById(id);
    done(null, user || false);
  } catch (err) {
    done(err);
  }
});
