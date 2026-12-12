import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import request from 'supertest';

// The tests delete all data first, so they only run against a test database
const databaseName = new URL(process.env.DATABASE_URL ?? 'postgresql://unset/').pathname;
if (!/test/i.test(databaseName)) {
  throw new Error('Set DATABASE_URL to a separate test database whose name contains "test".');
}
process.env.SESSION_SECRET ||= 'secret-for-tests-only';

const { default: app, shutdown } = await import('../app.js');
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

const ada = request.agent(app);
const grace = request.agent(app);
const alan = request.agent(app);
const visitor = request.agent(app);

const form = (req, data = {}) => req.type('form').send(data);
const listErrors = (html) => [...html.matchAll(/<li>\s*([^<]*?)\s*<\/li>/g)].map((m) => m[1]);
const decode = (text) => text.replaceAll('&#39;', "'").replaceAll('&#34;', '"').replaceAll('&amp;', '&');
const count = (html, pattern) => (html.match(pattern) || []).length;

async function signUp(agent, username) {
  const res = await form(agent.post('/sign-up'), { username, password: 'password123', confirmPassword: 'password123' });
  assert.equal(res.status, 302);
  return res;
}

// Follows a redirect and returns the flash message shown on the next page
async function flashAfter(agent, res) {
  assert.equal(res.status, 302, `expected a redirect, got ${res.status}`);
  const page = await agent.get(res.headers.location.replace(/#.*/, ''));
  const match = page.text.match(/class="flash flash-(\w+)"[^>]*>([^<]*)</);
  return match ? [match[1], decode(match[2])] : null;
}

before(async () => {
  await pool.query('TRUNCATE users, follows, posts, likes, comments RESTART IDENTITY CASCADE');
});

after(async () => {
  await pool.end();
  await shutdown();
});

describe('signing in', () => {
  it('is needed to see anything but the account pages', async () => {
    for (const url of ['/', '/users', '/users/ada', '/posts/1', '/requests', '/profile', '/anything-else']) {
      const res = await visitor.get(url);
      assert.equal(res.headers.location, '/log-in', url);
    }
    assert.equal((await form(visitor.post('/posts'), { body: 'hi' })).headers.location, '/log-in');
    assert.equal((await visitor.get('/log-in')).status, 200);
    assert.equal((await visitor.get('/sign-up')).status, 200);
    assert.equal((await visitor.get('/styles.css')).status, 200);
  });

  it('works with a new account', async () => {
    const res = await signUp(ada, 'ada');
    assert.equal(res.headers.location, '/users');
    assert.match((await ada.get('/users')).text, /Welcome to Hearth!/);
    await signUp(grace, 'grace');
    await signUp(alan, 'alan');
  });

  it('validates sign-up and keeps the guest name free', async () => {
    let res = await form(visitor.post('/sign-up'), { username: 'a!', password: 'short', confirmPassword: 'x' });
    assert.equal(res.status, 400);
    assert.equal(listErrors(res.text).length, 3);
    res = await form(visitor.post('/sign-up'), { username: 'Guest', password: 'password123', confirmPassword: 'password123' });
    assert.equal(res.status, 400);
    res = await form(visitor.post('/sign-up'), { username: 'ADA', password: 'password123', confirmPassword: 'password123' });
    assert.ok(listErrors(res.text).includes('That username is already taken.'));
    assert.equal((await visitor.post('/sign-up')).status, 400);
  });

  it('works with a password, and rejects a wrong one', async () => {
    await alan.post('/log-out');
    assert.equal((await alan.get('/')).headers.location, '/log-in');
    let res = await form(alan.post('/log-in'), { username: 'alan', password: 'wrong-password' });
    assert.equal(res.headers.location, '/log-in');
    assert.match((await alan.get('/log-in')).text, /Incorrect username or password\./);
    res = await form(alan.post('/log-in'), { username: 'Alan', password: 'password123' });
    assert.equal(res.headers.location, '/');
  });

  it('works as a guest without an account', async () => {
    const guest = request.agent(app);
    let res = await guest.post('/guest');
    assert.equal(res.headers.location, '/');
    const home = await guest.get('/');
    assert.match(home.text, /You are signed in as a guest/);
    assert.match(home.text, /href="\/users\/guest">Profile</);

    // A second guest shares the same account
    res = await request.agent(app).post('/guest');
    assert.equal(res.status, 302);
    const { rows } = await pool.query("SELECT COUNT(*)::int AS n FROM users WHERE username = 'guest'");
    assert.equal(rows[0].n, 1);
    res = await form(visitor.post('/log-in'), { username: 'guest', password: 'password123' });
    assert.equal(res.headers.location, '/log-in');
    await pool.query("DELETE FROM users WHERE username = 'guest'");
  });
});

describe('profiles', () => {
  it('can be edited', async () => {
    const res = await form(ada.post('/profile'), { displayName: ' Ada Lovelace ', bio: 'Maths & machines <3' });
    assert.equal(res.headers.location, '/users/ada');
    const page = await ada.get('/users/ada');
    assert.match(page.text, /<h1>Ada Lovelace<\/h1>/);
    assert.match(page.text, /Maths &amp; machines &lt;3/);
    assert.match(page.text, /Edit profile/);
    assert.match(page.text, /src="https:\/\/www\.gravatar\.com\/avatar\/[0-9a-f]{64}\?d=identicon&amp;s=192"/);
    assert.match(page.text, /<strong>0<\/strong> posts/);
  });

  it('are validated', async () => {
    const res = await form(ada.post('/profile'), { displayName: '', bio: 'x'.repeat(201) });
    assert.equal(res.status, 400);
    assert.deepEqual(listErrors(res.text), ['Display names must be 1 to 40 characters.', 'Bios can be up to 200 characters.']);
    assert.equal((await ada.post('/profile')).status, 400);
  });

  it('answer 404 for unknown users', async () => {
    assert.equal((await ada.get('/users/nobody')).status, 404);
    assert.equal((await ada.get('/users/bad%20name')).status, 404);
  });
});

describe('following', () => {
  it('lists other users with follow buttons', async () => {
    const page = await grace.get('/users');
    assert.match(page.text, /Ada Lovelace/);
    assert.match(page.text, /@alan/);
    assert.doesNotMatch(page.text, /@grace/);
    assert.equal(count(page.text, />Follow<span/g), 2);
  });

  it('starts with a request', async () => {
    let res = await grace.post('/users/ada/follow').set('Referer', 'http://127.0.0.1/users');
    assert.deepEqual(await flashAfter(grace, res), ['success', 'Follow request sent to Ada Lovelace.']);
    const page = await grace.get('/users');
    assert.match(page.text, /@ada &middot; Requested/);
    assert.equal(count(page.text, />Cancel request<span/g), 1);
    assert.equal(count(page.text, />Follow<span/g), 1);

    // Asking twice doesn't create a second request
    res = await grace.post('/users/ada/follow');
    assert.equal(res.headers.location, '/users/ada');
    const { rows } = await pool.query('SELECT COUNT(*)::int AS n FROM follows');
    assert.equal(rows[0].n, 1);
    assert.match((await ada.get('/users/ada')).text, /<strong>0<\/strong> followers/);
  });

  it("can't target yourself or unknown users", async () => {
    const res = await grace.post('/users/grace/follow');
    assert.deepEqual(await flashAfter(grace, res), ['error', "You can't follow yourself."]);
    assert.equal((await grace.post('/users/nobody/follow')).status, 404);
  });

  it('shows the request to the other user, who can accept it', async () => {
    const home = await ada.get('/');
    assert.match(home.text, /Requests <span class="count">1<\/span>/);
    const requests = await ada.get('/requests');
    assert.match(requests.text, /@grace wants to follow you/);
    assert.doesNotMatch((await alan.get('/requests')).text, /wants to follow you/);

    const res = await form(ada.post('/requests/grace'), { action: 'accept' });
    assert.deepEqual(await flashAfter(ada, res), ['success', 'grace now follows you.']);
    assert.match((await ada.get('/users/ada')).text, /<strong>1<\/strong> follower</);
    const profile = await grace.get('/users/ada');
    assert.match(profile.text, />Unfollow<span/);
    assert.match((await grace.get('/users/grace')).text, /<strong>1<\/strong> following/);

    const again = await form(ada.post('/requests/grace'), { action: 'accept' });
    assert.deepEqual(await flashAfter(ada, again), ['error', 'That follow request is no longer there.']);
  });

  it('lets requests be declined or cancelled', async () => {
    await alan.post('/users/ada/follow');
    let res = await form(ada.post('/requests/alan'), { action: 'decline' });
    assert.deepEqual(await flashAfter(ada, res), ['success', 'You declined the request from alan.']);
    assert.match((await alan.get('/users/ada')).text, />Follow<span/);

    await alan.post('/users/grace/follow');
    res = await form(alan.post('/users/grace/follow'), { action: 'unfollow' });
    assert.equal(res.status, 302);
    assert.doesNotMatch((await grace.get('/requests')).text, /wants to follow you/);
    // Nobody can accept a request on someone else's behalf
    await alan.post('/users/grace/follow');
    res = await form(ada.post('/requests/alan'), { action: 'accept' });
    assert.deepEqual(await flashAfter(ada, res), ['error', 'That follow request is no longer there.']);
    assert.match((await alan.get('/users/grace')).text, />Cancel request<span/);
  });
});

describe('posts', () => {
  let adaPost;
  let alanPost;

  it('are validated', async () => {
    let res = await form(ada.post('/posts'), { body: '   ' });
    assert.deepEqual(await flashAfter(ada, res), ['error', 'Write something to post.']);
    res = await form(ada.post('/posts'), { body: 'x'.repeat(1001) });
    assert.deepEqual(await flashAfter(ada, res), ['error', 'Posts can be up to 1,000 characters.']);
    res = await ada.post('/posts');
    assert.deepEqual(await flashAfter(ada, res), ['error', 'Write something to post.']);
  });

  it('can be created and show up in the feed', async () => {
    const res = await form(ada.post('/posts'), { body: 'Hello from Ada! <script>alert(1)</script>' });
    assert.deepEqual(await flashAfter(ada, res), ['success', 'Your post is up.']);
    await form(alan.post('/posts'), { body: "Alan's first post" });
    const { rows } = await pool.query('SELECT id, author_id FROM posts ORDER BY id');
    [adaPost, alanPost] = rows.map((row) => row.id);

    const feed = await ada.get('/');
    assert.match(feed.text, /Hello from Ada! &lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.doesNotMatch(feed.text, /<script>alert/);
    assert.match(feed.text, /0 likes/);
    assert.match(feed.text, /0 comments/);
  });

  it('reach followers only after the request is accepted', async () => {
    const graceFeed = await grace.get('/');
    assert.match(graceFeed.text, /Hello from Ada!/, 'grace follows ada');
    assert.doesNotMatch(graceFeed.text, /Alan&#39;s first post/, 'grace does not follow alan');
    const alanFeed = await alan.get('/');
    assert.match(alanFeed.text, /Alan&#39;s first post/, 'your own posts are in your feed');
    assert.doesNotMatch(alanFeed.text, /Hello from Ada!/, "alan's request to ada was declined");
    assert.doesNotMatch((await ada.get('/')).text, /Alan&#39;s first post/);
  });

  it('are shown on the author profile and on their own page', async () => {
    const profile = await alan.get('/users/ada');
    assert.match(profile.text, /Hello from Ada!/);
    assert.match(profile.text, /<strong>1<\/strong> post</);
    const page = await alan.get(`/posts/${adaPost}`);
    assert.equal(page.status, 200);
    assert.match(page.text, /Hello from Ada!/);
    assert.match(page.text, /href="\/users\/ada">Ada Lovelace</);
    for (const id of ['999999', 'abc', '0', '99999999999']) {
      assert.equal((await alan.get(`/posts/${id}`)).status, 404, id);
    }
  });

  it('can be liked and unliked', async () => {
    let res = await form(grace.post(`/posts/${adaPost}/like`).set('Referer', 'http://127.0.0.1/'), { action: 'like' });
    assert.equal(res.headers.location, `/#post-${adaPost}`);
    await form(grace.post(`/posts/${adaPost}/like`), { action: 'like' });
    await alan.post(`/posts/${adaPost}/like`);
    let page = await grace.get(`/posts/${adaPost}`);
    assert.match(page.text, /2 likes/);
    assert.match(page.text, /aria-pressed="true">Liked</);
    assert.match((await ada.get(`/posts/${adaPost}`)).text, /aria-pressed="false">Like</);

    res = await form(grace.post(`/posts/${adaPost}/like`), { action: 'unlike' });
    assert.equal(res.headers.location, `/posts/${adaPost}#post-${adaPost}`);
    page = await grace.get(`/posts/${adaPost}`);
    assert.match(page.text, /1 like</);
    assert.match(page.text, /aria-pressed="false">Like</);
    assert.equal((await grace.post('/posts/999999/like')).status, 404);

    // Links to other sites in the Referer header are never followed
    res = await form(grace.post(`/posts/${adaPost}/like`).set('Referer', 'https://evil.example/steal'), { action: 'like' });
    assert.equal(res.headers.location, `/posts/${adaPost}#post-${adaPost}`);
  });

  it('can be commented on', async () => {
    let res = await form(grace.post(`/posts/${adaPost}/comments`), { body: '  Nice post, Ada! <b>bold</b> ' });
    assert.equal(res.headers.location, `/posts/${adaPost}#post-${adaPost}`);
    res = await form(grace.post(`/posts/${adaPost}/comments`), { body: '' });
    assert.deepEqual(await flashAfter(grace, res), ['error', 'Write a comment first.']);
    res = await form(grace.post(`/posts/${adaPost}/comments`), { body: 'x'.repeat(501) });
    assert.deepEqual(await flashAfter(grace, res), ['error', 'Comments can be up to 500 characters.']);
    assert.equal((await form(grace.post('/posts/999999/comments'), { body: 'hi' })).status, 404);

    const page = await ada.get(`/posts/${adaPost}`);
    assert.match(page.text, /Nice post, Ada! &lt;b&gt;bold&lt;\/b&gt;/);
    assert.match(page.text, /1 comment</);
    assert.match(page.text, /href="\/users\/grace">grace</);
  });

  it('show the latest three comments in the feed and all of them on the post page', async () => {
    for (const text of ['Second', 'Third', 'Fourth']) await form(alan.post(`/posts/${adaPost}/comments`), { body: text });
    const feed = await ada.get('/');
    assert.match(feed.text, /View all 4 comments/);
    assert.doesNotMatch(feed.text, /Nice post, Ada!/);
    assert.ok(feed.text.indexOf('Second') < feed.text.indexOf('Fourth'), 'oldest first');
    const page = await ada.get(`/posts/${adaPost}`);
    assert.match(page.text, /Nice post, Ada!/);
    assert.doesNotMatch(page.text, /View all/);
  });

  it('can only be deleted by their author', async () => {
    let res = await grace.post(`/posts/${adaPost}/delete`);
    assert.equal(res.status, 403);
    assert.doesNotMatch((await grace.get(`/posts/${adaPost}`)).text, />Delete</);
    assert.match((await ada.get(`/posts/${adaPost}`)).text, />Delete</);

    res = await ada.post(`/posts/${adaPost}/delete`);
    assert.deepEqual(await flashAfter(ada, res), ['success', 'Your post was deleted.']);
    assert.equal((await ada.get(`/posts/${adaPost}`)).status, 404);
    const { rows } = await pool.query('SELECT (SELECT COUNT(*) FROM likes)::int AS likes, (SELECT COUNT(*) FROM comments)::int AS comments');
    assert.deepEqual(rows[0], { likes: 0, comments: 0 });
    assert.equal((await alan.get(`/posts/${alanPost}`)).status, 200);
  });

  it('leave a feed when you unfollow their author', async () => {
    await form(ada.post('/posts'), { body: 'Another one from Ada' });
    assert.match((await grace.get('/')).text, /Another one from Ada/);
    const res = await form(grace.post('/users/ada/follow'), { action: 'unfollow' });
    assert.deepEqual(await flashAfter(grace, res), ['success', 'You are no longer following Ada Lovelace.']);
    assert.doesNotMatch((await grace.get('/')).text, /Another one from Ada/);
  });
});
