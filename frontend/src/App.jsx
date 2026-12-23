import { useCallback, useEffect, useState } from 'react'
import { Link, NavLink, Outlet, Route, Routes, useLocation } from 'react-router-dom'
import { getCurrentUser } from './api/auth.js'
import './App.css'
import HomePage from './pages/HomePage.jsx'
import ProfilePage from './pages/ProfilePage.jsx'
import LoginPage from './pages/LoginPage.jsx'
import RegistrationPage from './pages/RegistrationPage.jsx'
import RequireLogin from './components/RequireLogin.jsx'
import RequireAdmin from './components/RequireAdmin.jsx'
import VerificationStatusBanner from './components/VerificationStatusBanner.jsx'
import AdminLayout from './components/AdminLayout.jsx'
import AdminVerificationPage from './pages/AdminVerificationPage.jsx'
import { isAdministrator } from './api/verification.js'
import MyListingsPage from './pages/MyListingsPage.jsx'
import MyPetsPage from './pages/MyPetsPage.jsx'

function Layout() {
  const { pathname } = useLocation()
  const [session, setSession] = useState(null)
  const status = session?.pathname === pathname ? session.status : 'loading'
  const user = status === 'authenticated' ? session.user : null

  useEffect(() => {
    let active = true

    getCurrentUser().then(
      user => {
        if (active) setSession({ pathname, status: user ? 'authenticated' : 'guest', user })
      },
      () => {
        if (active) setSession({ pathname, status: 'error' })
      },
    )

    return () => { active = false }
  }, [pathname])

  const syncVerification = useCallback((profile) => {
    // Update only the current user's verification status, never their role.
    setSession(current => current?.pathname === pathname && current.user?.id === profile.id
      ? { ...current, user: { ...current.user, verification_status: profile.verification_status } }
      : current)
  }, [pathname])

  return (
    <>
      <a className="skip-link" href="#main-content">Skip to content</a>
      <header className="site-header">
        <nav className="site-nav" aria-label="Main navigation">
          <Link className="brand" to="/"><i className="fa-solid fa-paw" aria-hidden="true" />PetPals</Link>
          <div className="nav-links">
            {status === 'authenticated' ? (
              <>
                <NavLink to="/profile">My profile</NavLink>
                {isAdministrator(user) ? (
                  <NavLink to="/admin">Administration</NavLink>
                ) : (
                  <>
                    <NavLink to="/my-pets">My pets</NavLink>
                    <NavLink to="/my-listings">My listings</NavLink>
                  </>
                )}
              </>
            ) : (
              <NavLink className="nav-signin" to="/login"><i className="fa-brands fa-google" aria-hidden="true" /><span>Sign in</span></NavLink>
            )}
          </div>
        </nav>
      </header>
      <main id="main-content" tabIndex={-1}>
        <VerificationStatusBanner user={user} />
        <Outlet context={{ status, user, syncVerification }} />
      </main>
    </>
  )
}

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<HomePage />} />
        <Route path="login" element={<LoginPage />} />
        <Route path="register" element={<RegistrationPage />} />

        <Route element={<RequireLogin />}>
          <Route path="profile" element={<ProfilePage />} />
          <Route path="my-pets" element={<MyPetsPage />} />
          <Route path="my-listings" element={<MyListingsPage />} />
        </Route>

        <Route element={<RequireAdmin />}>
          <Route path="admin" element={<AdminLayout />}>
            <Route index element={<AdminVerificationPage />} />
          </Route>
        </Route>
      </Route>
    </Routes>
  )
}
