from dataclasses import dataclass
from math import asin, cos, degrees, pi, radians, sin
from typing import Annotated

from fastapi import Depends, HTTPException, Query
from sqlalchemy import ColumnElement, and_, func, or_

from .models import Spot

EARTH_RADIUS_KM = 6_371.0088
DEFAULT_RADIUS_KM = 30


@dataclass(frozen=True, slots=True)
class NearbyArea:
    latitude: float
    longitude: float
    radius_km: float

    def contains_spot(self) -> ColumnElement[bool]:
        angular_radius = self.radius_km / EARTH_RADIUS_KM
        latitude_delta = degrees(angular_radius)
        min_latitude = max(-90, self.latitude - latitude_delta)
        max_latitude = min(90, self.latitude + latitude_delta)
        bounds = [Spot.latitude.between(min_latitude, max_latitude)]
        cos_latitude = cos(radians(self.latitude))

        # The indexed bounding box narrows the search. A circle that reaches a pole can
        # include every longitude, and a box across the antimeridian has two ranges.
        if min_latitude > -90 and max_latitude < 90:
            longitude_delta = degrees(asin(min(1.0, sin(angular_radius) / cos_latitude)))
            west = self.longitude - longitude_delta
            east = self.longitude + longitude_delta
            if west <= -180:
                bounds.append(or_(Spot.longitude >= west + 360, Spot.longitude <= east))
            elif east >= 180:
                bounds.append(or_(Spot.longitude >= west, Spot.longitude <= east - 360))
            else:
                bounds.append(Spot.longitude.between(west, east))

        # Compare haversines directly. No inverse trig or distance calculation is needed
        # in the database, and the formula works across the antimeridian.
        latitude_sine = func.sin((Spot.latitude - self.latitude) * (pi / 360))
        longitude_sine = func.sin((Spot.longitude - self.longitude) * (pi / 360))
        haversine = (
            latitude_sine * latitude_sine
            + cos_latitude * func.cos(Spot.latitude * (pi / 180)) * longitude_sine * longitude_sine
        )
        return and_(*bounds, haversine <= sin(angular_radius / 2) ** 2)


def nearby_area(
    near_latitude: Annotated[float | None, Query(ge=-90, le=90, allow_inf_nan=False)] = None,
    near_longitude: Annotated[float | None, Query(ge=-180, le=180, allow_inf_nan=False)] = None,
    radius_km: Annotated[float | None, Query(ge=1, le=100, allow_inf_nan=False)] = None,
) -> NearbyArea | None:
    if near_latitude is None or near_longitude is None:
        if near_latitude is None and near_longitude is None and radius_km is None:
            return None
        raise HTTPException(
            status_code=422, detail="Provide near_latitude and near_longitude together"
        )
    return NearbyArea(near_latitude, near_longitude, radius_km or DEFAULT_RADIUS_KM)


Nearby = Annotated[NearbyArea | None, Depends(nearby_area)]
