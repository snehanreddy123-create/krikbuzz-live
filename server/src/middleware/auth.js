import jwt from 'jsonwebtoken';
import { config } from '../config.js';

export function signToken(user) {
  return jwt.sign(
    { sub: user.id, email: user.email, name: user.name, role: user.role },
    config.jwtSecret,
    { expiresIn: config.tokenTtl }
  );
}

export function verifyToken(token) {
  return jwt.verify(token, config.jwtSecret);
}

function extractBearer(req) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  return token || null;
}

export function attachAuthUser(db) {
  return function requireAuth(req, res, next) {
    const token = extractBearer(req);
    if (!token) {
      return res.status(401).json({ error: 'Authentication required. Provide Authorization: Bearer <token>.' });
    }
    try {
      const payload = verifyToken(token);
      const user = db.prepare('SELECT id, email, name, role, created_at FROM users WHERE id = ?').get(payload.sub);
      if (!user) {
        return res.status(401).json({ error: 'Invalid session user.' });
      }
      req.user = user;
      return next();
    } catch {
      return res.status(401).json({ error: 'Invalid or expired token.' });
    }
  };
}

export function optionalAuth(db) {
  return function (req, _res, next) {
    const token = extractBearer(req);
    if (!token) return next();
    try {
      const payload = verifyToken(token);
      const user = db.prepare('SELECT id, email, name, role, created_at FROM users WHERE id = ?').get(payload.sub);
      if (user) req.user = user;
    } catch {
      // ignore invalid optional token
    }
    return next();
  };
}

export function requireAdmin(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Admin role required for this action.' });
  }
  return next();
}
