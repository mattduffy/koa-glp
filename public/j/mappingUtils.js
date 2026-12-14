const EARTH_RADIUS_M = 6371000
const toRad = (deg) => (deg * Math.PI) / 180

// Approximate bounds of Geneva Lake walking path (west edge padded to include
// the westernmost path vertex at -88.572709).
export const LAKE_BOUNDS = {
  north: 42.59294,
  east: -88.43203,
  south: 42.54484,
  west: -88.5735,
}

export function isWithinBounds(loc, bounds = LAKE_BOUNDS) {
  if (!loc) return false
  const { latitude, longitude } = loc
  return latitude <= bounds.north
    && latitude >= bounds.south
    && longitude <= bounds.east
    && longitude >= bounds.west
}

// Great-circle distance in meters.
export function haversineMeters(lat1, lon1, lat2, lon2) {
  const dLat = toRad(lat2 - lat1)
  const dLon = toRad(lon2 - lon1)
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2
  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

// Closest point to p on segment a-b. Points are { latitude, longitude }.
// Uses a local equirectangular projection, accurate at walking-path scales.
export function closestPointOnSegment(p, a, b) {
  const k = Math.cos(toRad(p.latitude))
  const ax = a.longitude * k
  const ay = a.latitude
  const bx = b.longitude * k
  const by = b.latitude
  const px = p.longitude * k
  const py = p.latitude
  const dx = bx - ax
  const dy = by - ay
  const len2 = dx * dx + dy * dy
  let t = len2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len2
  t = Math.max(0, Math.min(1, t))
  return {
    latitude: a.latitude + t * (b.latitude - a.latitude),
    longitude: a.longitude + t * (b.longitude - a.longitude),
  }
}

// lineStringCoordinates: GeoJSON [lon, lat, ...] pairs.
// Returns { point: { latitude, longitude }, distance (meters), segmentIndex } or null.
export function findClosestPointOnLine(userLocation, lineStringCoordinates) {
  if (!userLocation
    || !Array.isArray(lineStringCoordinates)
    || lineStringCoordinates.length === 0) {
    return null
  }
  const toPt = (c) => ({ latitude: c[1], longitude: c[0] })
  if (lineStringCoordinates.length === 1) {
    const point = toPt(lineStringCoordinates[0])
    return {
      point,
      distance: haversineMeters(
        userLocation.latitude,
        userLocation.longitude,
        point.latitude,
        point.longitude,
      ),
      segmentIndex: 0,
    }
  }
  let closest = null
  for (let i = 1; i < lineStringCoordinates.length; i += 1) {
    const point = closestPointOnSegment(
      userLocation,
      toPt(lineStringCoordinates[i - 1]),
      toPt(lineStringCoordinates[i]),
    )
    const distance = haversineMeters(
      userLocation.latitude,
      userLocation.longitude,
      point.latitude,
      point.longitude,
    )
    if (closest === null || distance < closest.distance) {
      closest = { point, distance, segmentIndex: i - 1 }
    }
  }
  return closest
}

// piers: documents from /mapkit/locate, each with value.coords as "lon,lat".
export function nearestN(origin, piers, n = 3) {
  return piers
    .map((p) => {
      const [lon, lat] = String(p.value.coords).split(',').map(parseFloat)
      return {
        pier: p,
        distance: haversineMeters(origin.latitude, origin.longitude, lat, lon),
      }
    })
    .filter((x) => Number.isFinite(x.distance))
    .sort((a, b) => a.distance - b.distance)
    .slice(0, n)
    .map((x) => x.pier)
}
