import { Router } from 'express';
import * as authController from '../controllers/authController.js';
import * as postController from '../controllers/postController.js';
import * as userController from '../controllers/userController.js';
import { redirectIfLoggedIn, requireLogin } from '../controllers/helpers.js';

const indexRouter = Router();

// Everything except these account pages needs a login
indexRouter.get('/sign-up', redirectIfLoggedIn, authController.signUpGet);
indexRouter.post('/sign-up', redirectIfLoggedIn, authController.signUpPost);
indexRouter.get('/log-in', redirectIfLoggedIn, authController.logInGet);
indexRouter.post('/log-in', redirectIfLoggedIn, authController.logInPost);
indexRouter.post('/guest', redirectIfLoggedIn, authController.guestLogIn);
indexRouter.post('/log-out', authController.logOutPost);

indexRouter.use(requireLogin);

indexRouter.get('/', postController.showFeed);
indexRouter.post('/posts', postController.createPost);
indexRouter.get('/posts/:postId', postController.showPost);
indexRouter.post('/posts/:postId/delete', postController.deletePost);
indexRouter.post('/posts/:postId/like', postController.likePost);
indexRouter.post('/posts/:postId/comments', postController.createComment);

indexRouter.get('/users', userController.listUsers);
indexRouter.get('/users/:username', userController.showUser);
indexRouter.post('/users/:username/follow', userController.follow);
indexRouter.get('/requests', userController.listRequests);
indexRouter.post('/requests/:username', userController.answerRequest);
indexRouter.get('/profile', userController.editProfileGet);
indexRouter.post('/profile', userController.editProfilePost);

export default indexRouter;
