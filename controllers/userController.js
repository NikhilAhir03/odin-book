import { body, validationResult } from 'express-validator';
import * as db from '../db/queries.js';
import { findUser, redirectBack, setFlash } from './helpers.js';

const profileRules = [
  body('displayName')
    .isString()
    .withMessage('Enter a display name.')
    .bail()
    .trim()
    .isLength({ min: 1, max: 40 })
    .withMessage('Display names must be 1 to 40 characters.'),
  body('bio')
    .default('')
    .isString()
    .withMessage('The bio must be text.')
    .bail()
    .trim()
    .isLength({ max: 200 })
    .withMessage('Bios can be up to 200 characters.'),
];

export async function listUsers(req, res) {
  res.render('users', { title: 'People', users: await db.getOtherUsers(req.user.id) });
}

export async function showUser(req, res) {
  const user = await findUser(req, res);
  if (!user) return;
  const isMe = user.id === req.user.id;
  const [counts, posts, followState] = await Promise.all([
    db.getProfileCounts(user.id),
    db.getPostsByAuthor(user.id, req.user.id),
    isMe ? null : db.getFollowState(req.user.id, user.id),
  ]);
  res.render('user', { title: user.displayName, user, isMe, counts, posts, followState });
}

// Sends a follow request, or with action=unfollow stops following or cancels the request
export async function follow(req, res) {
  const user = await findUser(req, res);
  if (!user) return;
  if (user.id === req.user.id) {
    setFlash(req, 'error', "You can't follow yourself.");
  } else if (req.body?.action === 'unfollow') {
    await db.removeFollow(req.user.id, user.id);
    setFlash(req, 'success', `You are no longer following ${user.displayName}.`);
  } else if (!(await db.getFollowState(req.user.id, user.id))) {
    await db.requestFollow(req.user.id, user.id);
    setFlash(req, 'success', `Follow request sent to ${user.displayName}.`);
  }
  redirectBack(req, res, `/users/${user.username}`);
}

export async function listRequests(req, res) {
  res.render('requests', { title: 'Follow requests', requests: await db.getFollowRequests(req.user.id) });
}

// Accepts or declines a follow request sent to the logged-in user
export async function answerRequest(req, res) {
  const user = await findUser(req, res);
  if (!user) return;
  const accept = req.body?.action === 'accept';
  const changed = accept ? await db.acceptFollow(user.id, req.user.id) : await db.removeFollow(user.id, req.user.id);
  if (!changed) setFlash(req, 'error', 'That follow request is no longer there.');
  else if (accept) setFlash(req, 'success', `${user.displayName} now follows you.`);
  else setFlash(req, 'success', `You declined the request from ${user.displayName}.`);
  res.redirect('/requests');
}

export function editProfileGet(req, res) {
  const { displayName, bio } = req.user;
  res.render('profile-form', { title: 'Your profile', errors: [], values: { displayName, bio } });
}

export const editProfilePost = [
  ...profileRules,
  async (req, res) => {
    const errors = validationResult(req).array();
    if (errors.length > 0) {
      const text = (value) => (typeof value === 'string' ? value : '');
      res.status(400).render('profile-form', {
        title: 'Your profile',
        errors,
        values: { displayName: text(req.body?.displayName), bio: text(req.body?.bio) },
      });
      return;
    }
    await db.updateProfile(req.user.id, { displayName: req.body.displayName, bio: req.body.bio });
    setFlash(req, 'success', 'Your profile has been saved.');
    res.redirect(`/users/${req.user.username}`);
  },
];
