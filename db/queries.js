import { prisma } from '../lib/prisma.js';

// Prisma's error code for a unique constraint violation
export const isUniqueViolation = (err) => err?.code === 'P2002';

const MAX_ID = 2147483647;
const isValidId = (id) => Number.isInteger(id) && id > 0 && id <= MAX_ID;

const userFields = { id: true, username: true, displayName: true, bio: true, createdAt: true };
const authorFields = { select: { id: true, username: true, displayName: true } };

// What to load for a post: its author, counts, whether this user liked it, and some comments
const postFields = (userId, commentLimit) => ({
  id: true,
  body: true,
  createdAt: true,
  authorId: true,
  author: authorFields,
  _count: { select: { likes: true, comments: true } },
  likes: { where: { userId }, select: { userId: true } },
  comments: {
    select: { id: true, body: true, createdAt: true, author: authorFields },
    orderBy: { id: 'desc' },
    take: commentLimit,
  },
});

const shapePost = ({ _count, likes, comments, ...post }) => ({
  ...post,
  likeCount: _count.likes,
  commentCount: _count.comments,
  liked: likes.length > 0,
  comments: comments.reverse(), // oldest first
});

/* ===== Users ===== */

export function createUser({ username, passwordHash, displayName }) {
  return prisma.user.create({ data: { username, passwordHash, displayName }, select: userFields });
}

export function getUserById(id) {
  return prisma.user.findUnique({ where: { id }, select: userFields });
}

// Usernames are matched without caring about capital letters
export function getUserByUsername(username) {
  return prisma.user.findFirst({
    where: { username: { equals: username, mode: 'insensitive' } },
    select: { ...userFields, passwordHash: true },
  });
}

export function updateProfile(userId, { displayName, bio }) {
  return prisma.user.update({ where: { id: userId }, data: { displayName, bio }, select: userFields });
}

// Everyone except this user, with how this user relates to each: 'following', 'requested' or null
export async function getOtherUsers(userId) {
  const [users, follows] = await Promise.all([
    prisma.user.findMany({ where: { id: { not: userId } }, select: userFields, orderBy: { displayName: 'asc' } }),
    prisma.follow.findMany({ where: { followerId: userId }, select: { followingId: true, accepted: true } }),
  ]);
  const states = new Map(follows.map((follow) => [follow.followingId, follow.accepted ? 'following' : 'requested']));
  return users.map((user) => ({ ...user, followState: states.get(user.id) ?? null }));
}

// Numbers shown on a profile page
export async function getProfileCounts(userId) {
  const [posts, followers, following] = await Promise.all([
    prisma.post.count({ where: { authorId: userId } }),
    prisma.follow.count({ where: { followingId: userId, accepted: true } }),
    prisma.follow.count({ where: { followerId: userId, accepted: true } }),
  ]);
  return { posts, followers, following };
}

/* ===== Following ===== */

export async function getFollowState(followerId, followingId) {
  const follow = await prisma.follow.findUnique({
    where: { followerId_followingId: { followerId, followingId } },
    select: { accepted: true },
  });
  if (!follow) return null;
  return follow.accepted ? 'following' : 'requested';
}

// Sends a follow request. Asking again changes nothing.
export async function requestFollow(followerId, followingId) {
  await prisma.follow.upsert({
    where: { followerId_followingId: { followerId, followingId } },
    update: {},
    create: { followerId, followingId },
  });
}

// Stops following, cancels a request, or declines one. Returns false if there was nothing to remove.
export async function removeFollow(followerId, followingId) {
  const { count } = await prisma.follow.deleteMany({ where: { followerId, followingId } });
  return count > 0;
}

export async function acceptFollow(followerId, followingId) {
  const { count } = await prisma.follow.updateMany({
    where: { followerId, followingId, accepted: false },
    data: { accepted: true },
  });
  return count > 0;
}

export async function getFollowRequests(userId) {
  const requests = await prisma.follow.findMany({
    where: { followingId: userId, accepted: false },
    select: { createdAt: true, follower: { select: userFields } },
    orderBy: { createdAt: 'desc' },
  });
  return requests.map((request) => request.follower);
}

export function countFollowRequests(userId) {
  return prisma.follow.count({ where: { followingId: userId, accepted: false } });
}

/* ===== Posts ===== */

// Recent posts by the user and by the people they follow
export async function getFeed(userId) {
  const follows = await prisma.follow.findMany({
    where: { followerId: userId, accepted: true },
    select: { followingId: true },
  });
  const authorIds = [userId, ...follows.map((follow) => follow.followingId)];
  const posts = await prisma.post.findMany({
    where: { authorId: { in: authorIds } },
    select: postFields(userId, 3),
    orderBy: { id: 'desc' },
    take: 50,
  });
  return posts.map(shapePost);
}

export async function getPostsByAuthor(authorId, userId) {
  const posts = await prisma.post.findMany({
    where: { authorId },
    select: postFields(userId, 3),
    orderBy: { id: 'desc' },
    take: 50,
  });
  return posts.map(shapePost);
}

// One post with all of its comments
export async function getPost(id, userId) {
  if (!isValidId(id)) return null;
  const post = await prisma.post.findUnique({ where: { id }, select: postFields(userId, 500) });
  return post ? shapePost(post) : null;
}

export function createPost(authorId, body) {
  return prisma.post.create({ data: { authorId, body }, select: { id: true } });
}

export async function deletePost(id, authorId) {
  const { count } = await prisma.post.deleteMany({ where: { id, authorId } });
  return count > 0;
}

export async function likePost(userId, postId) {
  await prisma.like.upsert({
    where: { userId_postId: { userId, postId } },
    update: {},
    create: { userId, postId },
  });
}

export async function unlikePost(userId, postId) {
  await prisma.like.deleteMany({ where: { userId, postId } });
}

export function createComment(authorId, postId, body) {
  return prisma.comment.create({ data: { authorId, postId, body }, select: { id: true } });
}
