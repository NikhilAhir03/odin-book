import { createHash } from 'node:crypto';
import * as db from '../db/queries.js';

export function requireLogin(req, res, next) {
  if (req.isAuthenticated()) return next();
  return res.redirect('/log-in');
}

export function redirectIfLoggedIn(req, res, next) {
  if (req.isAuthenticated()) return res.redirect('/');
  return next();
}

export function setFlash(req, type, message) {
  req.session.flash = { type, message };
}

export function renderNotFound(res) {
  res.status(404).render('404', { title: 'Page not found' });
}

// A generated profile picture from Gravatar. Every username gets its own pattern.
export function avatarUrl(user, size = 96) {
  const hash = createHash('sha256').update(`${user.username.toLowerCase()}@hearth.invalid`).digest('hex');
  return `https://www.gravatar.com/avatar/${hash}?d=identicon&s=${size}`;
}

// Finds the user named in the URL, or answers 404
export async function findUser(req, res) {
  const { username } = req.params;
  const user = /^[A-Za-z0-9_.-]{3,30}$/.test(username) ? await db.getUserByUsername(username) : null;
  if (!user) renderNotFound(res);
  return user;
}

// Goes back to the page a form was sent from, as long as it is one of ours
export function redirectBack(req, res, fallback, anchor = '') {
  let target = fallback;
  try {
    const referer = new URL(req.get('referer'));
    if (referer.hostname === req.hostname) target = referer.pathname;
  } catch {
    // No usable Referer header, so the fallback is used
  }
  res.redirect(`${target}${anchor}`);
}
