export { api, createApi, subscribeUnauthorized } from './client';
export { ApiError, isUnauthorized, messageForError } from './errors';
export { spotCategoryNames } from './types';
export type {
  AccountPublic,
  AuthSession,
  DirectionEvent,
  EmailVerification,
  NewPost,
  Passkey,
  PasskeyLoginOptions,
  PasskeyRegistrationOptions,
  PasskeyRegistrationVerification,
  PasskeyVerification,
  Post,
  PostFilters,
  Registration,
  RegistrationTicket,
  Spot,
  SpotCategory,
  SpotFilters,
  SpotPhoto,
  User,
} from './types';
