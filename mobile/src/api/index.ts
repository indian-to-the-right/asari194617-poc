export { api, createApi, subscribeUnauthorized } from './client';
export { ApiError, isUnauthorized, messageForError } from './errors';
export { spotCategoryNames } from './types';
export type {
  AuthSession,
  Credentials,
  NewPost,
  Post,
  PostFilters,
  Registration,
  Spot,
  SpotCategory,
  SpotFilters,
  User,
} from './types';
