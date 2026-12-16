const jwt = require('jsonwebtoken');

/**
 * Send an auth/RBAC JSON error after draining any active incoming request stream
 * (prevents ECONNRESET / "Failed to fetch" when rejecting large multipart uploads)
 */
const sendAuthError = (req, res, statusCode, message) => {
  const send = () => {
    if (!res.headersSent) {
      res.status(statusCode).json({
        success: false,
        message
      });
    }
  };

  if (req.readable && !req.readableEnded && !req.destroyed) {
    let settled = false;
    let drainedBytes = 0;
    const MAX_DRAIN_BYTES = 20 * 1024 * 1024;

    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      req.removeListener('data', onData);
      req.removeListener('end', finish);
      req.removeListener('error', finish);
      req.removeListener('close', finish);
      send();
    };

    const onData = (chunk) => {
      drainedBytes += chunk.length;
      if (drainedBytes > MAX_DRAIN_BYTES) {
        finish();
      }
    };

    const timer = setTimeout(finish, 3000);
    req.on('data', onData);
    req.once('end', finish);
    req.once('error', finish);
    req.once('close', finish);
    req.resume();
    return;
  }

  send();
};

/**
 * Middleware to verify JWT from httpOnly cookie or Authorization header
 */
const verifyToken = (req, res, next) => {
  try {
    let token = null;

    // Check cookie first
    if (req.cookies && req.cookies.token) {
      token = req.cookies.token;
    } 
    // Fallback to Bearer token in header
    else if (req.headers.authorization && req.headers.authorization.startsWith('Bearer ')) {
      token = req.headers.authorization.split(' ')[1];
    }

    if (!token) {
      return sendAuthError(req, res, 401, 'Authentication required. Please log in to continue.');
    }

    const secret = process.env.JWT_SECRET || 'dishasetu_super_secret_jwt_key_2026_student_portal';
    const decoded = jwt.verify(token, secret);

    req.user = {
      id: decoded.id,
      role: decoded.role,
      email: decoded.email,
      name: decoded.name
    };

    next();
  } catch (error) {
    if (error.name === 'TokenExpiredError') {
      return sendAuthError(req, res, 401, 'Your session has expired. Please log in again.');
    }
    return sendAuthError(req, res, 401, 'Invalid or corrupted authentication token.');
  }
};

/**
 * Middleware for Role-Based Access Control (RBAC)
 */
const requireRole = (...allowedRoles) => {
  return (req, res, next) => {
    if (!req.user) {
      return sendAuthError(req, res, 401, 'Authentication required.');
    }

    const userRole = (req.user.role || '').toLowerCase();
    const normalizedAllowed = allowedRoles.map(r => r.toLowerCase());

    if (!normalizedAllowed.includes(userRole)) {
      return sendAuthError(
        req,
        res,
        403,
        `Access denied. Authorized roles: [${allowedRoles.join(', ')}]. Your role: [${req.user.role}].`
      );
    }

    next();
  };
};

const adminOnly = requireRole('admin');

module.exports = {
  verifyToken,
  protect: verifyToken,
  requireRole,
  adminOnly
};
