import { NavLink, Outlet, useOutletContext } from 'react-router-dom'
import '../pages/AdminVerificationPage.css'

export default function AdminLayout() {
  const context = useOutletContext()
  return (
    <div className="admin-layout">
      <aside className="admin-sidebar">
        <p className="admin-eyebrow">PetPals administration</p>
        <h2>Admin panel</h2>
        <nav aria-label="Administrator navigation">
          <NavLink to="/admin" end><i className="fa-solid fa-user-check" aria-hidden="true" /> Verification queue</NavLink>
          <NavLink to="/profile"><i className="fa-solid fa-user" aria-hidden="true" /> My profile</NavLink>
        </nav>
        <p className="admin-sidebar-note">Review owner and helper profiles before they take part in bookings.</p>
      </aside>
      <div className="admin-content"><Outlet context={context} /></div>
    </div>
  )
}
