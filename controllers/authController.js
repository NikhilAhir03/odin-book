import bcrypt from 'bcryptjs';
import passport from 'passport';
import { body, validationResult } from 'express-validator';
import { randomBytes } from 'node:crypto';
import * as db from '../db/queries.js';

const signUpRules = [
  body('username')
    .isString()
    .withMessage('Choose a username.')
    .bail()
    .trim()
    .isLength({ min: 3, max: 30 })
    .withMessage('Username must be between 3 and 30 characters.')
    .bail()
    .matches(/^[A-Za-z0-9_.-]+$/)
    .withMessage('Username can only use letters, numbers, dots, dashes and underscores.')
    .bail()
    .custom((value) => value.toLowerCase() !== 'guest') // kept for the shared guest account
    .withMessage('That username is already taken.'),
  body('password')
    .isString()
    .withMessage('Choose a password.')
    .bail()
    .isLength({ min: 8 })
    .withMessage('Password must be at least 8 characters.')
    .bail()
    .custom((value) => Buffer.byteLength(value) <= 72)
    .withMessage('Password must be at most 72 characters.'),
  body('confirmPassword')
    .custom((value, { req }) => value === req.body?.password)
    .withMessage('The passwords do not match.'),
];

export function signUpGet(req, res) {
  res.render('sign-up', { title: 'Sign up', errors: [], username: '' });
}

export const signUpPost = [
  ...signUpRules,
  async (req, res, next) => {
    const username = typeof req.body?.username === 'string' ? req.body.username : '';
    const errors = validationResult(req).array();

    const showErrors = (list) =>
      res.status(400).render('sign-up', { title: 'Sign up', errors: list, username });

    if (errors.length > 0) return showErrors(errors);
    if (await db.getUserByUsername(username)) {
      return showErrors([{ msg: 'That username is already taken.' }]);
    }

    const passwordHash = await bcrypt.hash(req.body.password, 10);
    let user;
    try {
      user = await db.createUser({ username, passwordHash, displayName: username });
    } catch (err) {
      // Someone else took the name between the check and the insert
      if (db.isUniqueViolation(err)) return showErrors([{ msg: 'That username is already taken.' }]);
      throw err;
    }

    return req.login(user, (err) => {
      if (err) return next(err);
      req.session.flash = { type: 'success', message: 'Welcome to Hearth! Find some people to follow to fill your feed.' };
      return res.redirect('/users');
    });
  },
];

export function logInGet(req, res) {
  const messages = req.session.messages || [];
  delete req.session.messages;
  res.render('log-in', { title: 'Log in', error: messages.at(-1) });
}

export const logInPost = passport.authenticate('local', {
  successRedirect: '/',
  failureRedirect: '/log-in',
  failureMessage: true,
  badRequestMessage: 'Enter your username and password.',
});

// Lets visitors look around without signing up, using a shared guest account
export async function guestLogIn(req, res, next) {
  let guest = await db.getUserByUsername('guest');
  if (!guest) {
    // Nobody knows this password, so the account can only be used through this button
    const passwordHash = await bcrypt.hash(randomBytes(32).toString('hex'), 10);
    try {
      guest = await db.createUser({ username: 'guest', passwordHash, displayName: 'Guest' });
    } catch (err) {
      if (!db.isUniqueViolation(err)) throw err;
      guest = await db.getUserByUsername('guest');
    }
  }
  return req.login({ id: guest.id }, (err) => {
    if (err) return next(err);
    req.session.flash = { type: 'success', message: 'You are signed in as a guest. Have a look around!' };
    return res.redirect('/');
  });
}

export function logOutPost(req, res, next) {
  req.logout((err) => {
    if (err) return next(err);
    return res.redirect('/log-in');
  });
}
