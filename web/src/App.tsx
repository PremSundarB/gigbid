import { useState } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useNavigate } from 'react-router-dom';
import { sessionStore, type Session } from './api';
import AuthPage from './pages/AuthPage';
import BrowsePage from './pages/BrowsePage';
import ProjectPage from './pages/ProjectPage';
import NewProjectPage from './pages/NewProjectPage';
import MyBidsPage from './pages/MyBidsPage';

export default function App() {
  const [session, setSession] = useState<Session | null>(sessionStore.get());
  const navigate = useNavigate();

  const signIn = (next: Session) => {
    sessionStore.set(next);
    setSession(next);
    navigate('/');
  };
  const signOut = () => {
    sessionStore.clear();
    setSession(null);
  };

  const role = session?.user.role;
  return (
    <>
      <header className="topbar">
        <Link to="/" className="brand">GigBid</Link>
        <NavLink to="/" end>Projects</NavLink>
        {role === 'SELLER' && <NavLink to="/projects/new">Post a project</NavLink>}
        {role === 'FREELANCER' && <NavLink to="/my-bids">My bids</NavLink>}
        <span className="spacer" />
        {session ? (
          <>
            <span className="muted">{session.user.name} · {role?.toLowerCase()}</span>
            <button className="link" onClick={signOut}>Sign out</button>
          </>
        ) : (
          <NavLink to="/signin">Sign in</NavLink>
        )}
      </header>
      <main>
        <Routes>
          <Route path="/" element={<BrowsePage />} />
          <Route path="/projects/:id" element={<ProjectPage session={session} />} />
          <Route path="/signin" element={<AuthPage onSignIn={signIn} />} />
          <Route path="/projects/new" element={role === 'SELLER' ? <NewProjectPage /> : <Navigate to="/signin" />} />
          <Route path="/my-bids" element={role === 'FREELANCER' ? <MyBidsPage /> : <Navigate to="/signin" />} />
          <Route path="*" element={<Navigate to="/" />} />
        </Routes>
      </main>
    </>
  );
}
