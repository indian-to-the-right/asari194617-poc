import type { ReactNode } from 'react';

import type { Spot } from '../../api';

export type MapPoint = Pick<Spot, 'id' | 'name' | 'latitude' | 'longitude'> & {
  markerLabel?: string;
};

export type MapCoordinates = Pick<MapPoint, 'latitude' | 'longitude'>;

export type MapPreviewProps = {
  selectedSpot?: MapPoint;
  focusedSpot?: MapPoint;
  spots: MapPoint[];
  onSelect: (id: number) => void;
  token?: string | null;
  onRequireAccount?: () => void;
  fallback?: ReactNode;
  refreshKey?: number;
  currentLocation: MapCoordinates | null;
  centerRequest: number;
  mapPadding: { top: number; bottom: number; left: number; right: number };
};
