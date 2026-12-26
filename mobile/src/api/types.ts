export interface User {
  id: number;
  username: string;
  display_name: string;
}

export interface AccountPublic extends User {
  has_email: boolean;
}

export interface Registration {
  registration_ticket: string;
  username: string;
  display_name: string;
}

export interface AuthSession {
  token: string;
  user: AccountPublic;
}

export interface RegistrationTicket {
  registration_ticket: string;
}

export type EmailVerification = AuthSession | RegistrationTicket;

interface PasskeyChallenge<T> {
  challenge_id: string;
  options: T;
}

export type PasskeyRegistrationOptions =
  PasskeyChallenge<PublicKeyCredentialCreationOptionsJSON>;
export type PasskeyLoginOptions =
  PasskeyChallenge<PublicKeyCredentialRequestOptionsJSON>;

export interface PasskeyVerification {
  challenge_id: string;
  credential: object;
}

export interface PasskeyRegistrationVerification extends PasskeyVerification {
  name?: string;
}

export interface Passkey {
  id: number;
  name: string | null;
  created_at: string;
}

export type SpotCategory = 'viewpoint' | 'cafe' | 'rest' | 'onsen';

export const spotCategoryNames: Record<SpotCategory, string> = {
  viewpoint: '景色',
  cafe: 'カフェ',
  rest: '休憩',
  onsen: '温泉',
};

export interface Spot {
  id: number;
  name: string;
  category: SpotCategory;
  region: string;
  description: string;
  latitude: number;
  longitude: number;
  parking: string | null;
  illustration: string | null;
  created_at: string;
  saved: boolean;
  post_count: number;
  has_photo?: boolean;
}

export interface SpotPhoto {
  url: string;
  attributions: {
    display_name: string;
    uri: string | null;
    photo_uri: string | null;
  }[];
  google_maps_uri: string;
}

interface Page {
  limit?: number;
  offset?: number;
}

interface NearbyFilters {
  near_latitude?: number;
  near_longitude?: number;
  radius_km?: number;
}

export interface SpotFilters extends Page, NearbyFilters {
  before_created_at?: string;
  before_id?: number;
  q?: string;
  category?: SpotCategory;
  region?: string;
  saved?: boolean;
}

export interface Post {
  id: number;
  body: string;
  author: User;
  spot:
    | (Pick<Spot, 'id' | 'name'> &
        Partial<Pick<Spot, 'latitude' | 'longitude'>>)
    | null;
  created_at: string;
  like_count: number;
  liked: boolean;
}

export interface PostFilters extends Page, NearbyFilters {
  spot_id?: number;
  located?: boolean;
  before_id?: number;
  before_created_at?: string;
  after_id?: number;
  after_created_at?: string;
}

export interface NewPost {
  body: string;
  spot_id?: number;
}

export type DirectionEvent =
  | 'detail_view'
  | 'directions_first'
  | 'directions_repeat'
  | 'directions_success'
  | 'directions_failure';
