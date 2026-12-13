function calculateHaversineDistance(lat1, lon1, lat2, lon2) {
  const R = 6371 // Earth radius in kilometers
  const dLat = ((lat2 - lat1) * Math.PI) / 180
  const dLon = ((lon2 - lon1) * Math.PI) / 180
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2)
      + Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180)
      * Math.sin(dLon / 2) * Math.sin(dLon / 2)
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
  const distance = R * c
  return distance
}

export function findClosestPointOnLine(userLocation, lineStringCoordinates) {
  let closestPoint = null
  let minDistance = Infinity
  // Iterate through each point in the LineString
  for (let i = 0; i < lineStringCoordinates.length; i += 1) {
    const point = lineStringCoordinates[i]
    // Calculate distance between user and current point
    const distance = calculateHaversineDistance(
      userLocation.latitude,
      userLocation.longitude,
      point[1], // latitude
      point[0], // longitude
    )
    // Update closest point if this is closer
    if (distance < minDistance) {
      minDistance = distance
      closestPoint = {
        point,
        distance,
      }
    }
  }
  return closestPoint
}
