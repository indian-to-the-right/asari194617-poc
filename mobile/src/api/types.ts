export interface User {
  id: number;
  username: string;
  display_name: string;
}

export interface Credentials {
  username: string;
  password: string;
}

export interface Registration extends Credentials {
  display_name: string;
  registration_code?: string;
}

export interface AuthSession {
  token: string;
  user: User;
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
}

interface Page {
  limit?: number;
  offset?: number;
}

export interface SpotFilters extends Page {
  q?: string;
  category?: SpotCategory;
  region?: string;
  saved?: boolean;
}

export interface Post {
  id: number;
  body: string;
  author: User;
  spot: Pick<Spot, 'id' | 'name'> | null;
  created_at: string;
  like_count: number;
  liked: boolean;
}

export interface PostFilters extends Page {
  spot_id?: number;
}

export interface NewPost {
  body: string;
  spot_id?: number;
}
