import 'dotenv/config';
import path from 'node:path';
import express from 'express';
import session from 'express-session';
import passport from 'passport';
import { sessionStore } from './config/session.js';
import './config/passport.js';
import indexRouter from './routes/indexRouter.js';
import { avatarUrl } from './controllers/helpers.js';
import { countFollowRequests } from './db/queries.js';

if (!process.env.SESSION_SECRET) {
  throw new Error('SESSION_SECRET is not set. Copy .env.example to .env and fill it in.');
}

const app = express();
const isProduction = process.env.NODE_ENV === 'production';

app.set('views', path.join(import.meta.dirname, 'views'));
app.set('view engine', 'ejs');
app.disable('x-powered-by');

// Hosting platforms put the app behind a proxy that handles HTTPS
if (isProduction) app.set('trust proxy', 1);

app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  next();
});
app.use(express.static(path.join(import.meta.dirname, 'public')));
app.use(express.urlencoded({ extended: false, limit: '20kb' }));

app.use(
  session({
    store: sessionStore,
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
      maxAge: 7 * 24 * 60 * 60 * 1000, // one week
      httpOnly: true,
      sameSite: 'lax',
      secure: isProduction,
    },
  }),
);
app.use(passport.session());

const timeFormat = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });

app.use(async (req, res, next) => {
  res.locals.currentUser = req.user;
  res.locals.flash = req.session.flash;
  delete req.session.flash;
  res.locals.formatTime = (date) => `${timeFormat.format(new Date(date))} UTC`;
  res.locals.avatarUrl = avatarUrl;
  res.locals.requestCount = req.user ? await countFollowRequests(req.user.id) : 0;
  next();
});

app.use('/', indexRouter);

app.use((req, res) => {
  res.status(404).render('404', { title: 'Page not found' });
});

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err);
  if (res.headersSent) return undefined;
  return res.status(500).render('error', { title: 'Something went wrong' });
});

// Stops the session cleanup timer and closes the database connection
export function shutdown() {
  return sessionStore.shutdown();
}

export default app;
