import type { Spot } from '../../api';

export type MapPreviewProps = {
  height: number;
  selectedSpot: Spot;
  focusedSpot: Spot | undefined;
  spots: Spot[];
  onSelect: (id: number) => void;
  token: string | null;
  onRequireAccount: () => void;
};
