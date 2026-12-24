import { useEffect, useEffectEvent, useRef } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import './LocationMap.css'

const ZAGREB = [45.815, 15.982]

// Leaflet's default marker images break in a Vite build, so the pin is an icon font.
const PIN = L.divIcon({
  className: 'location-pin',
  html: '<i class="fa-solid fa-location-dot" aria-hidden="true"></i>',
  iconSize: [32, 32],
  iconAnchor: [16, 32],
})

// Map with one pin. `latitude` and `longitude` are numbers, or null when nothing
// is chosen yet. A click calls `onPick(latitude, longitude)`.
export default function LocationMap({ latitude, longitude, onPick }) {
  const container = useRef(null)
  const mapRef = useRef(null)
  // Always calls the newest onPick without creating the map again.
  const handlePick = useEffectEvent(onPick)

  // React does not draw the map: Leaflet does, inside our empty <div>.
  useEffect(() => {
    // Wheel zoom is off so that scrolling down the form does not zoom the map.
    const map = L.map(container.current, { scrollWheelZoom: false }).setView(ZAGREB, 12)
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map)
    map.on('click', (event) => {
      const { lat, lng } = event.latlng.wrap()
      // The database keeps six decimal places.
      handlePick(Number(lat.toFixed(6)), Number(lng.toFixed(6)))
    })
    mapRef.current = map
    return () => map.remove()
  }, [])

  useEffect(() => {
    if (latitude === null || longitude === null) return
    const map = mapRef.current
    const marker = L.marker([latitude, longitude], { icon: PIN, interactive: false, keyboard: false }).addTo(map)
    if (!map.getBounds().contains([latitude, longitude])) map.setView([latitude, longitude])
    return () => marker.remove()
  }, [latitude, longitude])

  return <div ref={container} className="location-map" role="region" aria-label="Map" />
}
