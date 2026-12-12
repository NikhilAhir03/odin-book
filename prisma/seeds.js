// Fills the database with made-up users, posts, follows, likes and comments.
// Run it with: npm run seed
import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { faker } from '@faker-js/faker';
import { prisma } from '../lib/prisma.js';

const USER_COUNT = 12;
// Every seeded user gets this password, so you can log in as any of them
const PASSWORD = 'password123';

faker.seed(2026);

if ((await prisma.user.count({ where: { username: { not: 'guest' } } })) > 0) {
  console.log('The database already has users, so nothing was added.');
  await prisma.$disconnect();
  process.exit(0);
}

const passwordHash = await bcrypt.hash(PASSWORD, 10);
const usernames = new Set();
const users = [];

while (users.length < USER_COUNT) {
  const firstName = faker.person.firstName();
  const lastName = faker.person.lastName();
  const username = `${firstName}.${lastName}`.toLowerCase().replace(/[^a-z0-9.]/g, '').slice(0, 30);
  if (username.length < 3 || username === 'guest' || usernames.has(username)) continue;
  usernames.add(username);
  users.push(
    await prisma.user.create({
      data: {
        username,
        passwordHash,
        displayName: `${firstName} ${lastName}`.slice(0, 40),
        bio: faker.person.bio().slice(0, 200),
        createdAt: faker.date.past({ years: 1 }),
      },
    }),
  );
}

// Each user follows a few others. Most requests are accepted, some are still waiting.
const follows = [];
for (const user of users) {
  const others = users.filter((other) => other.id !== user.id);
  for (const other of faker.helpers.arrayElements(others, { min: 2, max: 5 })) {
    follows.push({ followerId: user.id, followingId: other.id, accepted: faker.datatype.boolean({ probability: 0.8 }) });
  }
}
await prisma.follow.createMany({ data: follows });

const posts = [];
for (const user of users) {
  const count = faker.number.int({ min: 1, max: 4 });
  for (let i = 0; i < count; i += 1) {
    posts.push({ authorId: user.id, body: faker.lorem.sentences({ min: 1, max: 3 }), createdAt: faker.date.recent({ days: 20 }) });
  }
}
// Oldest first, so newer posts get higher ids
posts.sort((a, b) => a.createdAt - b.createdAt);
const savedPosts = await prisma.post.createManyAndReturn({ data: posts });

const likes = [];
const comments = [];
for (const post of savedPosts) {
  for (const user of faker.helpers.arrayElements(users, { min: 0, max: 6 })) {
    likes.push({ userId: user.id, postId: post.id });
  }
  for (const user of faker.helpers.arrayElements(users, { min: 0, max: 3 })) {
    comments.push({ authorId: user.id, postId: post.id, body: faker.lorem.sentence() });
  }
}
await prisma.like.createMany({ data: likes });
await prisma.comment.createMany({ data: comments });

console.log(
  `Added ${users.length} users, ${follows.length} follows, ${savedPosts.length} posts, ${likes.length} likes and ${comments.length} comments.`,
);
console.log(`Log in as "${users[0].username}" (or any other seeded user) with the password "${PASSWORD}".`);
await prisma.$disconnect();
