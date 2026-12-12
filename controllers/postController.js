import { body, validationResult } from 'express-validator';
import * as db from '../db/queries.js';
import { redirectBack, renderNotFound, setFlash } from './helpers.js';

const textRule = (field, max, emptyMessage, longMessage) =>
  body(field)
    .isString()
    .withMessage(emptyMessage)
    .bail()
    .trim()
    .notEmpty()
    .withMessage(emptyMessage)
    .bail()
    .isLength({ max })
    .withMessage(longMessage);

const postRules = [textRule('body', 1000, 'Write something to post.', 'Posts can be up to 1,000 characters.')];
const commentRules = [textRule('body', 500, 'Write a comment first.', 'Comments can be up to 500 characters.')];

const parseId = (value) => (/^\d{1,10}$/.test(value) ? Number(value) : 0);

async function findPost(req, res) {
  const post = await db.getPost(parseId(req.params.postId), req.user.id);
  if (!post) renderNotFound(res);
  return post;
}

export async function showFeed(req, res) {
  res.render('feed', { title: 'Home', posts: await db.getFeed(req.user.id) });
}

export async function showPost(req, res) {
  const post = await findPost(req, res);
  if (!post) return;
  res.render('post', { title: `Post by ${post.author.displayName}`, post });
}

export const createPost = [
  ...postRules,
  async (req, res) => {
    const errors = validationResult(req).array();
    if (errors.length > 0) {
      setFlash(req, 'error', errors[0].msg);
    } else {
      await db.createPost(req.user.id, req.body.body);
      setFlash(req, 'success', 'Your post is up.');
    }
    res.redirect('/');
  },
];

export async function deletePost(req, res) {
  const post = await findPost(req, res);
  if (!post) return;
  if (post.authorId !== req.user.id) {
    res.status(403).render('404', { title: 'Not allowed' });
    return;
  }
  await db.deletePost(post.id, req.user.id);
  setFlash(req, 'success', 'Your post was deleted.');
  res.redirect('/');
}

export async function likePost(req, res) {
  const post = await findPost(req, res);
  if (!post) return;
  if (req.body?.action === 'unlike') await db.unlikePost(req.user.id, post.id);
  else await db.likePost(req.user.id, post.id);
  redirectBack(req, res, `/posts/${post.id}`, `#post-${post.id}`);
}

export const createComment = [
  ...commentRules,
  async (req, res) => {
    const post = await findPost(req, res);
    if (!post) return;
    const errors = validationResult(req).array();
    if (errors.length > 0) setFlash(req, 'error', errors[0].msg);
    else await db.createComment(req.user.id, post.id, req.body.body);
    redirectBack(req, res, `/posts/${post.id}`, errors.length > 0 ? '' : `#post-${post.id}`);
  },
];
