import type { ImageSourcePropType } from 'react-native';

import cafe from '../../assets/spots/cafe.jpg';
import coast from '../../assets/spots/coast.jpg';
import mountain from '../../assets/spots/mountain.jpg';
import onsen from '../../assets/spots/onsen.jpg';
import rest from '../../assets/spots/rest.jpg';

const photos = new Map<string, ImageSourcePropType>([
  ['cafe', cafe],
  ['coast', coast],
  ['mountain', mountain],
  ['onsen', onsen],
  ['rest', rest],
]);

export function spotPhoto(key: string | null): ImageSourcePropType {
  return photos.get(key ?? '') ?? mountain;
}
