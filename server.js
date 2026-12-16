import dotenv from 'dotenv'
import express from 'express'
import cors from 'cors'
import bcrypt from 'bcryptjs'
import crypto from 'crypto'
import { query } from './db.js'
import { requireAuth, requireRole, signToken } from './auth.js'
import { cleanEmail, publicUser, randomTempPassword } from './utils.js'
import { searchIcd } from './icd.js'
import { sendEmail, buildProfessionalEmailHtml, buildCredentialsEmailHtml } from './email.js'

dotenv.config()

const SITE_URL = 'https://ectr.ahri.gov.et'
const LOGIN_URL = `${SITE_URL}/login`

const app = express()

const corsOriginEnv = process.env.CORS_ORIGIN
app.use(
  cors({
    origin: function (origin, callback) {
      if (!origin) return callback(null, true)
      if (corsOriginEnv) {
        if (corsOriginEnv === '*') return callback(null, true)
        const allowed = corsOriginEnv.split(',').map((o) => o.trim())
        if (allowed.includes(origin)) return callback(null, true)
      }
      if (
        origin.startsWith('http://localhost') ||
        origin.startsWith('http://127.0.0.1') ||
        origin.startsWith('https://localhost') ||
        origin.startsWith('https://127.0.0.1')
      ) {
        return callback(null, true)
      }
      // Dynamic fallback: accept the origin to prevent CORS blocking issues during server deployment
      return callback(null, true)
    }
  })
)
app.use(express.json({ limit: '50mb' }))

function isStoredUpload(value) {
  return !!(
    value &&
    typeof value === 'object' &&
    typeof value.name === 'string' &&
    typeof value.contentBase64 === 'string' &&
    value.contentBase64
  )
}

function toPublicUpload(value) {
  if (isStoredUpload(value)) {
    return {
      name: value.name,
      type: value.type || 'application/octet-stream',
      size: value.size || 0,
      downloadable: true
    }
  }
  return value
}

function sanitizeTrialDataForPublic(data) {
  const next = { ...(data || {}) }
  next.ethicsApprovals = Array.isArray(next.ethicsApprovals)
    ? next.ethicsApprovals.map((item) => ({
        ...item,
        document: toPublicUpload(item?.document)
      }))
    : []
  next.resultsSummaryDocs = Array.isArray(next.resultsSummaryDocs)
    ? next.resultsSummaryDocs.map((item) => toPublicUpload(item))
    : []
  return next
}

function sanitizeTrialForPublic(trial) {
  if (!trial) return trial
  return {
    ...trial,
    ectr_id: trial.ectr_id || null,
    trial_id: trial.ectr_id || trial.id,
    data: sanitizeTrialDataForPublic(trial?.data || {})
  }
}

function getApprovedTrialUpload(trial, category, index) {
  const data = trial?.data || {}
  const idx = Number(index)
  if (!Number.isInteger(idx) || idx < 0) return null

  if (category === 'ethics-approvals') {
    const items = Array.isArray(data.ethicsApprovals) ? data.ethicsApprovals : []
    return items[idx]?.document || null
  }

  if (category === 'results-summary') {
    const items = Array.isArray(data.resultsSummaryDocs) ? data.resultsSummaryDocs : []
    return items[idx] || null
  }

  return null
}

app.get('/api/health', async (_req, res) => {
  await query('SELECT 1')
  res.json({ ok: true })
})

app.get('/api/icd/search', requireAuth, async (req, res) => {
  try {
    const q = String(req.query.q || '').trim()
    if (q.length < 2) return res.json({ results: [] })

    const results = await searchIcd(q)
    return res.json({ results })
  } catch (err) {
    console.error('ICD search error:', err.message)
    return res.status(502).json({ message: 'Unable to search ICD-11 catalog at this moment. You can add terms manually.', results: [] })
  }
})


app.post('/api/auth/signup', async (req, res) => {
  const email = cleanEmail(req.body?.email)
  const password = String(req.body?.password || '')
  const institution = String(req.body?.institution || '').trim()
  const phone = String(req.body?.phone || req.body?.phoneNumber || '').trim()
  if (!email) return res.status(400).json({ message: 'Email is required.' })
  if (password.length < 8) return res.status(400).json({ message: 'Password must be at least 8 characters.' })
  if (!institution) return res.status(400).json({ message: 'Affiliated institution is required.' })
  if (!phone) return res.status(400).json({ message: 'Phone number is required.' })

  const existing = await query('SELECT id FROM users WHERE email = $1', [email])
  if (existing.rowCount) return res.status(409).json({ message: 'An account with this email already exists.' })

  const hash = await bcrypt.hash(password, 10)
  await query(
    `INSERT INTO users (role, email, password_hash, must_change_password, profile, registration_status)
     VALUES ('user', $1, $2, false, $3::jsonb, 'pending')`,
    [email, hash, JSON.stringify({ institution, phone })]
  )

  // 1. Send registration confirmation & account verification notice to the user
  try {
    const userConfirmHtml = buildCredentialsEmailHtml({
      title: 'Registration Received - Account Verification Pending',
      badgeText: 'Account Verification',
      badgeColor: '#0284c7',
      leadMessage: 'Thank you for registering on the Ethiopian Clinical Trial Registry (ECTR). Your account details have been received and are currently undergoing verification and administrator approval.',
      username: email,
      websiteUrl: SITE_URL,
      loginUrl: LOGIN_URL,
      actionNote: 'Your account is under review by registry administrators. Once verified and approved, you will be notified by email and will be able to sign in to the portal using your username and the password you created.',
      buttonLabel: 'Visit ECTR Portal'
    })

    sendEmail({
      to: email,
      subject: 'ECTR Account Registration - Verification Pending',
      body: `Hello!

Thank you for registering on the Ethiopian Clinical Trial Registry (ECTR).

Your account registration has been received and is pending administrator verification and approval.

--- Account Access Details ---
Website: ${SITE_URL}
Login URL: ${LOGIN_URL}
Login Username: ${email}
Status: Pending Administrator Verification & Approval
------------------------------

Once verified and approved by the registry administrator, you will be able to sign in using your username (${email}) and the password you created during registration.

Registry Portal: ${SITE_URL}`,
      html: userConfirmHtml
    }).catch(e => console.error('User registration notice email error:', e))
  } catch (err) {
    console.error('Error preparing user registration email:', err)
  }

  // 2. Notify registry administrators
  const admins = await query("SELECT email FROM users WHERE role = 'admin' OR role = 'super_admin'")
  const adminEmails = admins.rows.map(r => r.email)
  if (adminEmails.length > 0) {
    const adminNoticeHtml = buildCredentialsEmailHtml({
      title: 'New User Registration Pending Verification',
      badgeText: 'Action Required',
      badgeColor: '#ea580c',
      leadMessage: `A new researcher (${email}) has registered on the Ethiopian Clinical Trial Registry and requires verification and approval.`,
      username: email,
      websiteUrl: SITE_URL,
      loginUrl: `${SITE_URL}/dashboard/admin`,
      actionNote: `Affiliated Institution: ${institution || 'N/A'} | Phone: ${phone || 'N/A'}. Please review and approve or reject this account in the Admin Dashboard.`,
      buttonLabel: 'Review in Admin Dashboard'
    })

    sendEmail({
      to: adminEmails,
      subject: 'New User Registration Pending Approval - ECTR',
      body: `A new user (${email}) has registered and is waiting for your approval in the admin dashboard.

--- Registered User Details ---
Website: ${SITE_URL}
Login Username: ${email}
Affiliated Institution: ${institution}
Phone Number: ${phone}
Admin Portal: ${SITE_URL}/dashboard/admin
------------------------------`,
      html: adminNoticeHtml
    }).catch(e => console.error('Admin registration notice email error:', e))
  }

  return res.json({ ok: true, message: 'Registration submitted. An administrator must approve your account before you can sign in.' })
})

app.post('/api/auth/login', async (req, res) => {
  const email = cleanEmail(req.body?.email)
  const password = String(req.body?.password || '')
  const result = await query('SELECT * FROM users WHERE email = $1', [email])
  const user = result.rows[0]
  if (!user) return res.status(401).json({ message: 'Invalid email or password.' })

  const ok = await bcrypt.compare(password, user.password_hash)
  if (!ok) return res.status(401).json({ message: 'Invalid email or password.' })

  if (user.registration_status === 'pending') {
    return res.status(403).json({ message: 'Your account is pending administrator approval.' })
  }
  if (user.registration_status === 'rejected') {
    return res.status(403).json({ message: 'Your registration was not approved.' })
  }

  const token = signToken(user)
  return res.json({ ok: true, token, user: publicUser(user) })
})

app.post('/api/auth/forgot-password', async (req, res) => {
  const email = cleanEmail(req.body?.email)
  const genericMessage = 'If an account exists for that email, a password reset link has been sent.'
  if (!email) return res.json({ ok: true, message: genericMessage })

  const result = await query('SELECT * FROM users WHERE email = $1', [email])
  const user = result.rows[0]
  if (user) {
    if (user.registration_status === 'rejected') {
      return res.status(403).json({ message: 'Your registration was not approved.' })
    }
    const rawToken = crypto.randomBytes(32).toString('hex')
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex')
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000)
    await query(
      'UPDATE users SET reset_token_hash = $1, reset_token_expires_at = $2, updated_at = now() WHERE id = $3',
      [tokenHash, expiresAt, user.id]
    )

    const frontendUrl = process.env.FRONTEND_URL && !process.env.FRONTEND_URL.includes('localhost')
      ? process.env.FRONTEND_URL.replace(/\/+$/, '')
      : SITE_URL
    const resetLink = `${frontendUrl}/reset-password?token=${rawToken}`
    const emailHtml = buildCredentialsEmailHtml({
      title: 'Reset Your ECTR Password',
      badgeText: 'Password Reset Request',
      badgeColor: '#0284c7',
      leadMessage: 'We received a request to reset your password for the Ethiopian Clinical Trial Registry (ECTR). If you requested this reset, click the button below to choose a new password.',
      username: user.email,
      websiteUrl: SITE_URL,
      loginUrl: resetLink,
      actionNote: 'This password reset link is valid for 1 hour. If you did not request this, you can safely ignore this email.',
      buttonLabel: 'Reset Password Now'
    })
    sendEmail({
      to: user.email,
      subject: 'Reset Your ECTR Password',
      body: `We received a request to reset your Ethiopian Clinical Trial Registry password.

--- Account Access Details ---
Website: ${SITE_URL}
Login Username: ${user.email}
Reset Link (valid 1 hour): ${resetLink}
------------------------------

If you did not request this, you can safely ignore this email.`,
      html: emailHtml
    }).catch(e => console.error('Email error:', e))

    return res.json({ ok: true, message: genericMessage, resetLink, token: rawToken, role: user.role })
  }

  return res.json({ ok: true, message: genericMessage })
})

app.post('/api/auth/reset-password', async (req, res) => {
  const token = String(req.body?.token || '').trim()
  const newPassword = String(req.body?.newPassword || '')
  if (!token) return res.status(400).json({ message: 'Reset token is required.' })
  if (newPassword.length < 8) return res.status(400).json({ message: 'Password must be at least 8 characters.' })

  const tokenHash = crypto.createHash('sha256').update(token).digest('hex')
  const result = await query(
    'SELECT * FROM users WHERE reset_token_hash = $1 AND reset_token_expires_at > now()',
    [tokenHash]
  )
  const user = result.rows[0]
  if (!user) return res.status(400).json({ message: 'This reset link is invalid or has expired.' })

  const hash = await bcrypt.hash(newPassword, 10)
  await query(
    `UPDATE users
     SET password_hash = $1, must_change_password = false, reset_token_hash = NULL, reset_token_expires_at = NULL, updated_at = now()
     WHERE id = $2`,
    [hash, user.id]
  )

  const emailHtml = buildCredentialsEmailHtml({
    title: 'Your Password Has Been Reset',
    badgeText: 'Security Notice',
    badgeColor: '#16a34a',
    leadMessage: 'Your password for the Ethiopian Clinical Trial Registry (ECTR) was successfully updated.',
    username: user.email,
    websiteUrl: SITE_URL,
    loginUrl: LOGIN_URL,
    actionNote: 'If you did not initiate this change, please contact the ECTR administrator immediately.',
    buttonLabel: 'Sign In to ECTR Portal'
  })

  sendEmail({
    to: user.email,
    subject: 'Your ECTR Password Has Been Reset',
    body: `Hello!

Your Ethiopian Clinical Trial Registry (ECTR) password was just successfully reset.

--- Account Access Details ---
Website: ${SITE_URL}
Login URL: ${LOGIN_URL}
Login Username: ${user.email}
------------------------------

If you did not make this change, please contact an administrator immediately.`,
    html: emailHtml
  }).catch(e => console.error('Email error:', e))

  return res.json({ ok: true })
})

app.get('/api/auth/me', requireAuth, async (req, res) => {
  const result = await query('SELECT * FROM users WHERE id = $1', [req.auth.sub])
  const user = result.rows[0]
  if (!user) return res.status(401).json({ message: 'Session invalid.' })
  return res.json({ user: publicUser(user) })
})

app.post('/api/auth/change-password', requireAuth, async (req, res) => {
  const currentPassword = String(req.body?.currentPassword || '')
  const newPassword = String(req.body?.newPassword || '')
  if (newPassword.length < 8) return res.status(400).json({ message: 'Password must be at least 8 characters.' })

  const result = await query('SELECT * FROM users WHERE id = $1', [req.auth.sub])
  const user = result.rows[0]
  if (!user) return res.status(404).json({ message: 'Account not found.' })

  const ok = await bcrypt.compare(currentPassword, user.password_hash)
  if (!ok) return res.status(400).json({ message: 'Current password is incorrect.' })

  const hash = await bcrypt.hash(newPassword, 10)
  await query(
    'UPDATE users SET password_hash = $1, must_change_password = false, updated_at = now() WHERE id = $2',
    [hash, req.auth.sub]
  )
  return res.json({ ok: true })
})

app.patch('/api/users/me/profile', requireAuth, async (req, res) => {
  const profile = req.body?.profile || {}
  const result = await query(
    `UPDATE users
     SET profile = COALESCE(profile, '{}'::jsonb) || $1::jsonb, updated_at = now()
     WHERE id = $2
     RETURNING *`,
    [JSON.stringify(profile), req.auth.sub]
  )
  return res.json({ user: publicUser(result.rows[0]) })
})

app.get('/api/admin/users', requireAuth, requireRole('super_admin', 'admin'), async (_req, res) => {
  const result = await query('SELECT * FROM users ORDER BY created_at DESC')
  return res.json({ users: result.rows.map(publicUser) })
})

app.get('/api/admin/reviewers', requireAuth, requireRole('super_admin', 'admin'), async (_req, res) => {
  const result = await query("SELECT * FROM users WHERE role = 'reviewer' ORDER BY created_at DESC")
  return res.json({ reviewers: result.rows.map(publicUser) })
})

app.post('/api/admin/reviewers', requireAuth, requireRole('super_admin'), async (req, res) => {
  const email = cleanEmail(req.body?.email)
  if (!email) return res.status(400).json({ message: 'Email is required.' })

  const existing = await query('SELECT id FROM users WHERE email = $1', [email])
  if (existing.rowCount) return res.status(409).json({ message: 'An account with this email already exists.' })

  const tempPassword = randomTempPassword()
  const hash = await bcrypt.hash(tempPassword, 10)
  await query(
    `INSERT INTO users (role, email, password_hash, must_change_password, profile, registration_status)
     VALUES ('reviewer', $1, $2, true, '{}'::jsonb, 'approved')`,
    [email, hash]
  )
  
  try {
    const emailHtml = buildCredentialsEmailHtml({
      title: 'Your Reviewer Account Has Been Created',
      badgeText: 'Reviewer Account',
      leadMessage: 'Your reviewer account for the Ethiopian Clinical Trial Registry (ECTR) has been created by the administrator. Use the credentials below to log in.',
      username: email,
      password: tempPassword,
      passwordLabel: 'Temporary Password',
      websiteUrl: SITE_URL,
      loginUrl: LOGIN_URL,
      actionNote: 'Please log in to the registry portal immediately and change your temporary password.',
      buttonLabel: 'Log In to Reviewer Portal'
    })

    await sendEmail({
      to: email,
      subject: 'Your Reviewer Account Credentials - Ethiopian Clinical Trial Registry (ECTR)',
      body: `Hello!

Your reviewer account for the Ethiopian Clinical Trial Registry (ECTR) has been created.

--- Account Access Details ---
Website: ${SITE_URL}
Login URL: ${LOGIN_URL}
Login Username: ${email}
Temporary Password: ${tempPassword}
------------------------------

Please log in immediately and change your password.`,
      html: emailHtml
    })
  } catch (error) {
    console.error('Error sending reviewer welcome email:', error)
  }

  return res.json({ ok: true, tempPassword })
})

app.post('/api/admin/reviewers/reset-password', requireAuth, requireRole('super_admin'), async (req, res) => {
  const email = cleanEmail(req.body?.reviewerEmail || req.body?.email)
  if (!email) return res.status(400).json({ message: 'Reviewer email is required.' })

  const userResult = await query("SELECT * FROM users WHERE role = 'reviewer' AND email = $1", [email])
  const reviewer = userResult.rows[0]
  if (!reviewer) return res.status(404).json({ message: 'Reviewer not found.' })

  const customPassword = String(req.body?.newPassword || '').trim()
  if (customPassword && customPassword.length < 8) {
    return res.status(400).json({ message: 'Password must be at least 8 characters.' })
  }
  const tempPassword = customPassword || randomTempPassword()
  const hash = await bcrypt.hash(tempPassword, 10)
  await query(
    'UPDATE users SET password_hash = $1, must_change_password = $2, reset_token_hash = NULL, reset_token_expires_at = NULL, updated_at = now() WHERE id = $3',
    [hash, !customPassword, reviewer.id]
  )

  try {
    const emailHtml = buildCredentialsEmailHtml({
      title: 'Your Reviewer Password Has Been Reset',
      badgeText: 'Password Reset',
      leadMessage: 'Your password for the Ethiopian Clinical Trial Registry (ECTR) reviewer portal has been reset by the Super Administrator.',
      username: email,
      password: tempPassword,
      passwordLabel: customPassword ? 'New Password' : 'Temporary Password',
      websiteUrl: SITE_URL,
      loginUrl: LOGIN_URL,
      actionNote: customPassword ? 'Please log in to your account with your new password.' : 'Please log in immediately and change your temporary password.',
      buttonLabel: 'Log In to Reviewer Portal'
    })

    await sendEmail({
      to: email,
      subject: 'Your Reviewer Password Has Been Reset - Ethiopian Clinical Trial Registry (ECTR)',
      body: `Hello!

Your password for the Ethiopian Clinical Trial Registry (ECTR) has been reset.

--- Account Access Details ---
Website: ${SITE_URL}
Login URL: ${LOGIN_URL}
Login Username: ${email}
${customPassword ? `New Password: ${tempPassword}` : `Temporary Password: ${tempPassword}`}
------------------------------

Please log in to your account at: ${LOGIN_URL}`,
      html: emailHtml
    })
  } catch (error) {
    console.error('Error sending reviewer password reset email:', error)
  }

  return res.json({ ok: true, tempPassword, email: reviewer.email, user: publicUser(reviewer) })
})

app.get('/api/admin/admins', requireAuth, requireRole('super_admin'), async (_req, res) => {
  const result = await query("SELECT * FROM users WHERE role = 'admin' OR role = 'super_admin' ORDER BY created_at DESC")
  return res.json({ admins: result.rows.map(publicUser) })
})

app.post('/api/admin/admins', requireAuth, requireRole('super_admin'), async (req, res) => {
  const email = cleanEmail(req.body?.email)
  if (!email) return res.status(400).json({ message: 'Email is required.' })

  const existing = await query('SELECT id FROM users WHERE email = $1', [email])
  if (existing.rowCount) return res.status(409).json({ message: 'An account with this email already exists.' })

  const tempPassword = randomTempPassword()
  const hash = await bcrypt.hash(tempPassword, 10)
  await query(
    `INSERT INTO users (role, email, password_hash, must_change_password, profile, registration_status)
     VALUES ('admin', $1, $2, true, '{}'::jsonb, 'approved')`,
    [email, hash]
  )

  try {
    const emailHtml = buildCredentialsEmailHtml({
      title: 'Your Admin Account Has Been Created',
      badgeText: 'Admin Account',
      leadMessage: 'Your administrator account for the Ethiopian Clinical Trial Registry (ECTR) has been created. Use the credentials below to access the administrative dashboard.',
      username: email,
      password: tempPassword,
      passwordLabel: 'Temporary Password',
      websiteUrl: SITE_URL,
      loginUrl: LOGIN_URL,
      actionNote: 'Please log in immediately and change your temporary password.',
      buttonLabel: 'Log In to Admin Portal'
    })

    await sendEmail({
      to: email,
      subject: 'Your Admin Account Credentials - Ethiopian Clinical Trial Registry (ECTR)',
      body: `Hello!

Your admin account for the Ethiopian Clinical Trial Registry (ECTR) has been created.

--- Account Access Details ---
Website: ${SITE_URL}
Login URL: ${LOGIN_URL}
Login Username: ${email}
Temporary Password: ${tempPassword}
------------------------------

Please log in immediately and change your password.`,
      html: emailHtml
    })
  } catch (error) {
    console.error('Error sending admin welcome email:', error)
  }

  return res.json({ ok: true, tempPassword })
})

app.post('/api/admin/admins/reset-password', requireAuth, requireRole('super_admin'), async (req, res) => {
  const email = cleanEmail(req.body?.adminEmail || req.body?.email)
  if (!email) return res.status(400).json({ message: 'Admin email is required.' })

  const userResult = await query("SELECT * FROM users WHERE (role = 'admin' OR role = 'super_admin') AND email = $1", [email])
  const admin = userResult.rows[0]
  if (!admin) return res.status(404).json({ message: 'Admin not found.' })

  const customPassword = String(req.body?.newPassword || '').trim()
  if (customPassword && customPassword.length < 8) {
    return res.status(400).json({ message: 'Password must be at least 8 characters.' })
  }
  const tempPassword = customPassword || randomTempPassword()
  const hash = await bcrypt.hash(tempPassword, 10)
  await query(
    'UPDATE users SET password_hash = $1, must_change_password = $2, reset_token_hash = NULL, reset_token_expires_at = NULL, updated_at = now() WHERE id = $3',
    [hash, !customPassword, admin.id]
  )

  try {
    const emailHtml = buildCredentialsEmailHtml({
      title: 'Your Admin Password Has Been Reset',
      badgeText: 'Password Reset',
      leadMessage: 'Your password for the Ethiopian Clinical Trial Registry (ECTR) admin portal has been reset by the Super Administrator.',
      username: admin.email,
      password: tempPassword,
      passwordLabel: customPassword ? 'New Password' : 'Temporary Password',
      websiteUrl: SITE_URL,
      loginUrl: LOGIN_URL,
      actionNote: customPassword ? 'Please log in to your account with your new password.' : 'Please log in immediately and change your temporary password.',
      buttonLabel: 'Log In to Admin Portal'
    })

    await sendEmail({
      to: email,
      subject: 'Your Admin Password Has Been Reset - Ethiopian Clinical Trial Registry (ECTR)',
      body: `Hello!

Your password for the Ethiopian Clinical Trial Registry (ECTR) has been reset.

--- Account Access Details ---
Website: ${SITE_URL}
Login URL: ${LOGIN_URL}
Login Username: ${admin.email}
${customPassword ? `New Password: ${tempPassword}` : `Temporary Password: ${tempPassword}`}
------------------------------

Please log in to your account at: ${LOGIN_URL}`,
      html: emailHtml
    })
  } catch (error) {
    console.error('Error sending admin password reset email:', error)
  }

  return res.json({ ok: true, tempPassword, email: admin.email, user: publicUser(admin) })
})

app.post('/api/admin/users/reset-password', requireAuth, requireRole('super_admin'), async (req, res) => {
  const email = cleanEmail(req.body?.email || req.body?.userEmail)
  if (!email) return res.status(400).json({ message: 'Email is required.' })

  const userResult = await query('SELECT * FROM users WHERE email = $1', [email])
  const targetUser = userResult.rows[0]
  if (!targetUser) return res.status(404).json({ message: 'User not found.' })

  const customPassword = String(req.body?.newPassword || '').trim()
  if (customPassword && customPassword.length < 8) {
    return res.status(400).json({ message: 'Password must be at least 8 characters.' })
  }
  const passwordToSet = customPassword || randomTempPassword()
  const hash = await bcrypt.hash(passwordToSet, 10)
  await query(
    'UPDATE users SET password_hash = $1, must_change_password = $2, reset_token_hash = NULL, reset_token_expires_at = NULL, updated_at = now() WHERE id = $3',
    [hash, !customPassword, targetUser.id]
  )

  try {
    const emailHtml = buildCredentialsEmailHtml({
      title: 'Your Password Has Been Reset by Super Admin',
      badgeText: 'Password Reset',
      leadMessage: `Your password for the Ethiopian Clinical Trial Registry (ECTR) has been reset by the Super Administrator.`,
      username: targetUser.email,
      password: passwordToSet,
      passwordLabel: customPassword ? 'New Password' : 'Temporary Password',
      websiteUrl: SITE_URL,
      loginUrl: LOGIN_URL,
      actionNote: customPassword ? 'Please log in to your account with your new password.' : 'Please log in immediately and update your password.',
      buttonLabel: 'Log In to ECTR Portal'
    })

    await sendEmail({
      to: email,
      subject: 'Your ECTR Password Has Been Reset - Ethiopian Clinical Trial Registry (ECTR)',
      body: `Hello!

Your password for the Ethiopian Clinical Trial Registry (ECTR) has been reset by the Super Administrator.

--- Account Access Details ---
Website: ${SITE_URL}
Login URL: ${LOGIN_URL}
Login Username: ${targetUser.email}
${customPassword ? `New Password: ${passwordToSet}` : `Temporary Password: ${passwordToSet}`}
------------------------------

Please log in to your account at: ${LOGIN_URL}`,
      html: emailHtml
    })
  } catch (error) {
    console.error('Error sending password reset email:', error)
  }

  return res.json({
    ok: true,
    message: `Password for ${targetUser.email} (${targetUser.role}) has been reset successfully.`,
    tempPassword: passwordToSet,
    email: targetUser.email,
    role: targetUser.role,
    user: publicUser(targetUser)
  })
})

app.get('/api/admin/dashboard', requireAuth, requireRole('super_admin', 'admin'), async (_req, res) => {
  const stats = await query(
    `WITH role_counts AS (
      SELECT
        COUNT(*) FILTER (WHERE role = 'super_admin') AS super_admins,
        COUNT(*) FILTER (WHERE role = 'admin') AS admins,
        COUNT(*) FILTER (WHERE role = 'reviewer') AS reviewers,
        COUNT(*) FILTER (WHERE role = 'user') AS researchers
      FROM users
    ),
    trial_counts AS (
      SELECT
        COUNT(*) AS total_trials,
        COUNT(*) FILTER (WHERE status = 'pending') AS pending_trials
      FROM trials
    ),
    reg_pending AS (
      SELECT COUNT(*) AS pending_registrations
      FROM users
      WHERE role = 'user' AND registration_status = 'pending'
    )
    SELECT role_counts.*, trial_counts.*, reg_pending.pending_registrations
    FROM role_counts CROSS JOIN trial_counts CROSS JOIN reg_pending`
  )

  const recent = await query(
    `SELECT id, ectr_id, status, data, created_at, submitted_at, updated_at
     FROM trials
     ORDER BY COALESCE(submitted_at, created_at) DESC
     LIMIT 5`
  )
  return res.json({ stats: stats.rows[0], recentTrials: recent.rows })
})

app.post('/api/admin/users/:id/registration', requireAuth, requireRole('super_admin', 'admin'), async (req, res) => {
  const action = String(req.body?.action || '').trim()
  const userId = req.params.id
  if (!['approve', 'reject'].includes(action)) return res.status(400).json({ message: 'action must be approve or reject.' })

  const result = await query(`SELECT * FROM users WHERE id = $1 AND role = 'user'`, [userId])
  const target = result.rows[0]
  if (!target) return res.status(404).json({ message: 'User not found.' })
  if (target.registration_status === (action === 'approve' ? 'approved' : 'rejected')) {
    return res.json({ user: publicUser(target), message: `Account is already ${action}d.` })
  }

  let updatedRow
  if (action === 'approve') {
    const updated = await query(
      `UPDATE users SET registration_status = 'approved', must_change_password = false, updated_at = now() WHERE id = $1 RETURNING *`,
      [userId]
    )
    updatedRow = updated.rows[0]

    const emailHtml = buildCredentialsEmailHtml({
      title: 'Your ECTR Account Has Been Approved',
      badgeText: 'Registration Approved',
      badgeColor: '#16a34a',
      leadMessage: 'Congratulations! Your researcher account registration for the Ethiopian Clinical Trial Registry (ECTR) has been approved by the administrator. You may now sign in and begin submitting clinical trials.',
      username: target.email,
      password: null,
      websiteUrl: SITE_URL,
      loginUrl: LOGIN_URL,
      actionNote: 'Sign in using the password you created during signup.',
      buttonLabel: 'Sign In to ECTR Portal'
    })

    sendEmail({
      to: target.email,
      subject: 'Your ECTR Account Has Been Verified and Approved - Ethiopian Clinical Trial Registry',
      body: `Hello!

Your account registration for the Ethiopian Clinical Trial Registry (ECTR) has been approved.

--- Account Access Details ---
Website: ${SITE_URL}
Login URL: ${LOGIN_URL}
Login Username: ${target.email}
Password: (The password you created during signup)
------------------------------

You can now sign in using the password you created during signup at: ${LOGIN_URL}`,
      html: emailHtml
    }).catch(e => console.error('Email error:', e))
  } else {
    const updated = await query(
      `UPDATE users SET registration_status = 'rejected', updated_at = now() WHERE id = $1 RETURNING *`,
      [userId]
    )
    updatedRow = updated.rows[0]

    const emailHtml = buildCredentialsEmailHtml({
      title: 'Account Registration Status',
      badgeText: 'Registration Rejected',
      badgeColor: '#e11d48',
      leadMessage: 'We regret to inform you that your registration for the Ethiopian Clinical Trial Registry (ECTR) could not be approved at this time. If you believe this is in error, please contact the registry administrator.',
      username: target.email,
      password: null,
      websiteUrl: SITE_URL,
      loginUrl: LOGIN_URL,
      buttonLabel: 'Visit Registry Portal'
    })

    sendEmail({
      to: target.email,
      subject: 'ECTR Account Registration Update',
      body: `Hello,

We are sorry to inform you that your account registration for the Ethiopian Clinical Trial Registry (ECTR) has not been approved at this time.

Website: ${SITE_URL}
Account Email: ${target.email}

If you believe this is in error, please contact the registry administrator.`,
      html: emailHtml
    }).catch(e => console.error('Email error:', e))
  }

  return res.json({ user: publicUser(updatedRow) })
})

app.delete('/api/admin/users/:id', requireAuth, requireRole('super_admin'), async (req, res) => {
  const userId = req.params.id
  if (!userId) return res.status(400).json({ message: 'User ID is required.' })

  if (userId === req.auth.sub) {
    return res.status(400).json({ message: 'You cannot delete your own Super Admin account.' })
  }

  const result = await query('SELECT * FROM users WHERE id = $1', [userId])
  const target = result.rows[0]
  if (!target) return res.status(404).json({ message: 'User not found.' })

  await query('DELETE FROM users WHERE id = $1', [userId])

  return res.json({
    ok: true,
    message: `Account ${target.email} (${target.role}) has been permanently deleted.`,
    deletedUser: publicUser(target)
  })
})

async function getOrderedPreviousReviewers(trial) {
  if (!trial) return []
  const list = []
  const seenIds = new Set()

  // 1. Check explicit previous_reviewers JSONB column
  if (Array.isArray(trial.previous_reviewers)) {
    for (const r of trial.previous_reviewers) {
      const id = String(r.reviewerId || r.id || '').trim()
      if (id && !seenIds.has(id)) {
        seenIds.add(id)
        list.push({
          reviewerId: id,
          reviewerEmail: r.reviewerEmail || r.email || '',
          reviewerName: r.reviewerName || r.name || r.reviewerEmail || r.email || '',
          assignedAt: r.assignedAt || null,
          order: list.length + 1
        })
      }
    }
  }

  // 2. Check clarification_history chronologically
  if (Array.isArray(trial.clarification_history)) {
    for (const h of trial.clarification_history) {
      const pId = String(h.previousReviewerId || '').trim()
      if (pId && !seenIds.has(pId)) {
        seenIds.add(pId)
        list.push({
          reviewerId: pId,
          reviewerEmail: h.previousReviewerEmail || '',
          reviewerName: h.previousReviewerName || h.previousReviewerEmail || '',
          assignedAt: h.reassignedAt || null,
          order: list.length + 1
        })
      }
      const rId = String(h.reviewerId || '').trim()
      if (rId && !seenIds.has(rId)) {
        seenIds.add(rId)
        list.push({
          reviewerId: rId,
          reviewerEmail: h.reviewerEmail || '',
          reviewerName: h.reviewerName || h.reviewerEmail || '',
          assignedAt: h.createdAt || null,
          order: list.length + 1
        })
      }
      const nId = String(h.newReviewerId || '').trim()
      if (nId && !seenIds.has(nId)) {
        seenIds.add(nId)
        list.push({
          reviewerId: nId,
          reviewerEmail: h.newReviewerEmail || '',
          reviewerName: h.newReviewerName || h.newReviewerEmail || '',
          assignedAt: h.reassignedAt || null,
          order: list.length + 1
        })
      }
    }
  }

  // 3. Check reviewed_by or assigned_reviewer_id
  if (trial.reviewed_by && !seenIds.has(String(trial.reviewed_by).trim())) {
    const id = String(trial.reviewed_by).trim()
    seenIds.add(id)
    list.push({
      reviewerId: id,
      reviewerEmail: trial.reviewed_by_email || '',
      reviewerName: trial.reviewed_by_name || trial.reviewed_by_email || '',
      order: list.length + 1
    })
  }

  if (trial.assigned_reviewer_id && !seenIds.has(String(trial.assigned_reviewer_id).trim())) {
    const id = String(trial.assigned_reviewer_id).trim()
    seenIds.add(id)
    list.push({
      reviewerId: id,
      reviewerEmail: trial.assigned_reviewer_email || '',
      reviewerName: trial.admin_reviewing ? `${trial.assigned_reviewer_name || 'Administrator'} (Admin)` : (trial.assigned_reviewer_name || trial.assigned_reviewer_email || ''),
      order: list.length + 1
    })
  }

  // 4. Fill in missing user names/emails from database if any are blank
  const needLookup = list.filter((r) => !r.reviewerEmail || !r.reviewerName || r.reviewerName === r.reviewerEmail)
  if (needLookup.length > 0) {
    try {
      const ids = needLookup.map((r) => r.reviewerId)
      const usersRes = await query(`SELECT id, email, profile, role FROM users WHERE id = ANY($1::uuid[])`, [ids])
      const userMap = new Map(usersRes.rows.map((u) => [String(u.id), u]))
      for (const r of list) {
        const u = userMap.get(r.reviewerId)
        if (u) {
          if (!r.reviewerEmail) r.reviewerEmail = u.email
          if (!r.reviewerName || r.reviewerName === r.reviewerEmail) {
            const isAdm = u.role === 'admin' || u.role === 'super_admin'
            const baseName = u.profile?.fullName || u.email
            r.reviewerName = isAdm && !baseName.includes('Admin') ? `${baseName} (Administrator)` : baseName
          }
        }
      }
    } catch (e) {
      console.error('Error looking up reviewer details:', e)
    }
  }

  return list
}

app.get('/api/admin/trials/pending-queue', requireAuth, requireRole('super_admin', 'admin'), async (_req, res) => {
  const result = await query(
    `SELECT t.*, u.email AS researcher_email,
            r.email AS assigned_reviewer_email
     FROM trials t
     JOIN users u ON u.id = t.user_id
     LEFT JOIN users r ON r.id = t.assigned_reviewer_id
     WHERE t.status = 'pending'
     ORDER BY COALESCE(t.submitted_at, t.created_at) DESC`
  )
  const enriched = await Promise.all(
    result.rows.map(async (t) => {
      const ordered = await getOrderedPreviousReviewers(t)
      return { ...t, ordered_previous_reviewers: ordered }
    })
  )
  return res.json({ trials: enriched })
})

app.post('/api/admin/trials/:id/assign-reviewer', requireAuth, requireRole('super_admin', 'admin'), async (req, res) => {
  const reviewerId = String(req.body?.reviewerId || '').trim()
  if (!reviewerId) return res.status(400).json({ message: 'reviewerId is required.' })

  const rev = await query("SELECT id, email, profile FROM users WHERE id = $1 AND role = 'reviewer'", [reviewerId])
  if (!rev.rowCount) return res.status(400).json({ message: 'Invalid reviewer.' })
  const reviewerEmail = rev.rows[0].email
  const reviewerName = rev.rows[0].profile?.fullName || reviewerEmail

  const trialResult = await query('SELECT * FROM trials WHERE id::text = $1 OR ectr_id = $1', [req.params.id])
  const trial = trialResult.rows[0]
  if (!trial) return res.status(404).json({ message: 'Trial not found.' })

  if (trial.admin_reviewing) {
    return res.status(403).json({
      message: 'This trial is currently being reviewed by an administrator and cannot be assigned to another reviewer.'
    })
  }

  if (!['pending', 'clarification_requested', 'clarification_submitted', 'reviewed'].includes(trial.status)) {
    return res.status(400).json({ message: 'Cannot assign reviewer to approved or rejected trials.' })
  }

  const previousReviewerId = trial.assigned_reviewer_id
  const isReassignment = previousReviewerId && previousReviewerId !== reviewerId
  let previousReviewerEmail = null
  let previousReviewerName = null

  if (isReassignment) {
    const prevUser = await query('SELECT email, profile FROM users WHERE id = $1', [previousReviewerId])
    if (prevUser.rowCount > 0) {
      previousReviewerEmail = prevUser.rows[0].email
      previousReviewerName = prevUser.rows[0].profile?.fullName || previousReviewerEmail
    }
  }

  const reassignmentLog = isReassignment ? [{
    cycle: ((trial.clarification_history || []).length || 0) + 1,
    cycleType: 'reviewer_reassigned',
    reassignedAt: new Date().toISOString(),
    previousReviewerId,
    previousReviewerEmail,
    previousReviewerName,
    newReviewerId: reviewerId,
    newReviewerEmail: reviewerEmail,
    newReviewerName: reviewerName,
    adminId: req.auth.sub,
    adminEmail: req.auth.email
  }] : []

  // Maintain chronological order in previous_reviewers
  const existingPrevious = Array.isArray(trial.previous_reviewers) ? [...trial.previous_reviewers] : []
  const isAlreadyLast = existingPrevious.length > 0 && existingPrevious[existingPrevious.length - 1].reviewerId === reviewerId
  if (!isAlreadyLast) {
    existingPrevious.push({
      reviewerId,
      reviewerEmail,
      reviewerName,
      assignedAt: new Date().toISOString(),
      order: existingPrevious.length + 1
    })
  }

  const updated = await query(
    `UPDATE trials
     SET assigned_reviewer_id = $1,
         clarification_history = COALESCE(clarification_history, '[]'::jsonb) || $2::jsonb,
         previous_reviewers = $4::jsonb,
         updated_at = now()
     WHERE id = $3
     RETURNING *`,
    [reviewerId, JSON.stringify(reassignmentLog), trial.id, JSON.stringify(existingPrevious)]
  )
  const updatedTrial = updated.rows[0]

  try {
    const displayTrialId = updatedTrial.ectr_id || updatedTrial.id
    const subject = isReassignment
      ? `Trial Reassigned to You (${displayTrialId})`
      : `New Trial Assignment (${displayTrialId})`
    const body = isReassignment
      ? `You have been reassigned trial (Trial ID: ${displayTrialId}) for review. Previous reviewer comments and submitter clarifications are preserved on record in the trial history. Please log in to your reviewer dashboard.`
      : `You have been assigned a new trial (Trial ID: ${displayTrialId}) for review. Please log in to your reviewer dashboard.`

    await sendEmail({
      to: reviewerEmail,
      subject,
      body
    })
  } catch (error) {
    console.error('Reviewer assignment email error:', error)
  }

  return res.json({ trial: updatedTrial })
})

app.post('/api/admin/trials/:id/start-self-review', requireAuth, requireRole('super_admin', 'admin'), async (req, res) => {
  const trialResult = await query('SELECT * FROM trials WHERE id::text = $1 OR ectr_id = $1', [req.params.id])
  const trial = trialResult.rows[0]
  if (!trial) return res.status(404).json({ message: 'Trial not found.' })

  if (trial.status === 'approved') {
    return res.status(400).json({ message: 'Cannot review an already approved trial.' })
  }

  const adminId = req.auth.sub
  const adminEmail = req.auth.email
  const adminUser = await query('SELECT email, profile FROM users WHERE id = $1', [adminId])
  const adminName = adminUser.rows[0]?.profile?.fullName || adminEmail

  const previousReviewerId = trial.assigned_reviewer_id
  const claimLog = [{
    cycle: ((trial.clarification_history || []).length || 0) + 1,
    cycleType: 'admin_claimed_review',
    claimedAt: new Date().toISOString(),
    previousReviewerId: previousReviewerId || null,
    adminId,
    adminEmail,
    adminName,
    note: 'Administrator accepted and initiated self-review. Reassignment to other reviewers is locked.'
  }]

  const existingPrevious = Array.isArray(trial.previous_reviewers) ? [...trial.previous_reviewers] : []
  const isAlreadyLast = existingPrevious.length > 0 && existingPrevious[existingPrevious.length - 1].reviewerId === adminId
  if (!isAlreadyLast) {
    existingPrevious.push({
      reviewerId: adminId,
      reviewerEmail: adminEmail,
      reviewerName: `${adminName} (Administrator)`,
      assignedAt: new Date().toISOString(),
      order: existingPrevious.length + 1
    })
  }

  const updated = await query(
    `UPDATE trials
     SET admin_reviewing = true,
         assigned_reviewer_id = $1,
         clarification_history = COALESCE(clarification_history, '[]'::jsonb) || $2::jsonb,
         previous_reviewers = $3::jsonb,
         updated_at = now()
     WHERE id = $4
     RETURNING *`,
    [adminId, JSON.stringify(claimLog), JSON.stringify(existingPrevious), trial.id]
  )

  const updatedTrial = updated.rows[0]
  return res.json({
    ok: true,
    trial: updatedTrial,
    message: 'Admin self-review started. Reviewer reassignment is now locked.'
  })
})

app.get('/api/admin/trials/all', requireAuth, requireRole('super_admin', 'admin'), async (req, res) => {
  const status = String(req.query?.status || 'all').trim().toLowerCase()
  const q = String(req.query?.q || '').trim()

  const params = []
  const conditions = []

  if (status !== 'all') {
    if (status === 'clarification') {
      conditions.push(`t.status IN ('clarification_requested', 'clarification_submitted')`)
    } else if (['pending', 'approved', 'rejected', 'reviewed', 'draft'].includes(status)) {
      params.push(status)
      conditions.push(`t.status = $${params.length}`)
    }
  }

  if (q) {
    params.push(`%${q}%`)
    const paramIdx = params.length
    conditions.push(`(
      t.id::text ILIKE $${paramIdx} OR
      t.ectr_id ILIKE $${paramIdx} OR
      u.email ILIKE $${paramIdx} OR
      r.email ILIKE $${paramIdx} OR
      t.data->>'publicTitle' ILIKE $${paramIdx} OR
      t.data->>'title' ILIKE $${paramIdx} OR
      t.data->>'scientificTitle' ILIKE $${paramIdx} OR
      t.data->>'protocolNumber' ILIKE $${paramIdx} OR
      t.data->>'primarySponsor' ILIKE $${paramIdx}
    )`)
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''

  const queryText = `
    SELECT t.*,
           u.email AS researcher_email,
           u.profile AS researcher_profile,
           r.email AS assigned_reviewer_email,
           r.profile AS reviewer_profile
    FROM trials t
    JOIN users u ON u.id = t.user_id
    LEFT JOIN users r ON r.id = t.assigned_reviewer_id
    ${whereClause}
    ORDER BY COALESCE(t.updated_at, t.created_at) DESC
  `

  const result = await query(queryText, params)

  // Query summary counts across all statuses
  const countsRes = await query(`
    SELECT
      COUNT(*) AS total,
      COUNT(*) FILTER (WHERE status = 'approved') AS approved,
      COUNT(*) FILTER (WHERE status = 'pending') AS pending,
      COUNT(*) FILTER (WHERE status = 'reviewed') AS reviewed,
      COUNT(*) FILTER (WHERE status IN ('clarification_requested', 'clarification_submitted')) AS clarification,
      COUNT(*) FILTER (WHERE status = 'rejected') AS rejected,
      COUNT(*) FILTER (WHERE status = 'draft') AS draft
    FROM trials
  `)
  const c = countsRes.rows[0] || {}

  const enrichedTrials = await Promise.all(
    result.rows.map(async (t) => {
      const ordered = await getOrderedPreviousReviewers(t)
      return { ...t, ordered_previous_reviewers: ordered }
    })
  )

  return res.json({
    trials: enrichedTrials,
    counts: {
      all: Number(c.total || 0),
      approved: Number(c.approved || 0),
      pending: Number(c.pending || 0),
      reviewed: Number(c.reviewed || 0),
      clarification: Number(c.clarification || 0),
      rejected: Number(c.rejected || 0),
      draft: Number(c.draft || 0)
    }
  })
})

app.get('/api/admin/trials/decision-queue', requireAuth, requireRole('super_admin', 'admin'), async (_req, res) => {
  const result = await query(
    `SELECT t.*, u.email AS researcher_email,
            r.email AS assigned_reviewer_email
     FROM trials t
     JOIN users u ON u.id = t.user_id
     LEFT JOIN users r ON r.id = t.assigned_reviewer_id
     WHERE t.status = 'reviewed'
     ORDER BY t.updated_at DESC`
  )
  return res.json({ trials: result.rows })
})

app.post('/api/admin/trials/:id/approve', requireAuth, requireRole('super_admin', 'admin'), async (req, res) => {
  const note = String(req.body?.note || '').trim()

  const existing = await query('SELECT * FROM trials WHERE id::text = $1 OR ectr_id = $1', [req.params.id])
  const trialRow = existing.rows[0]
  if (!trialRow) return res.status(404).json({ message: 'Trial not found.' })
  if (trialRow.status !== 'reviewed') return res.status(400).json({ message: 'Only reviewed trials can be approved.' })

  const result = await query(
    `UPDATE trials
     SET status = 'approved',
         admin_comment = $1,
         approved_at = now(),
         rejected_at = NULL,
         last_approved_data = data,
         resubmission_type = NULL,
         updated_at = now()
     WHERE id = $2
     RETURNING *`,
    [note, trialRow.id]
  )
  const trial = result.rows[0]

  const recipients = await query(
    'SELECT email FROM users WHERE id = ANY($1::uuid[])',
    [[trial.user_id, trial.assigned_reviewer_id].filter(Boolean)]
  )
  if (recipients.rowCount > 0) {
    const displayId = trial.ectr_id || trial.id
    sendEmail({
      to: recipients.rows.map((r) => r.email),
      subject: `Trial Approved (${displayId})`,
      body: `Good news! Trial (Trial ID: ${displayId}) has been approved by the administrator.${note ? `\n\nAdmin note: "${note}"` : ''}`
    }).catch((error) => console.error('Trial approval email error:', error))
  }

  return res.json({ trial })
})

app.post('/api/admin/trials/:id/reject', requireAuth, requireRole('super_admin', 'admin'), async (req, res) => {
  const reason = String(req.body?.reason || '').trim()
  if (!reason) return res.status(400).json({ message: 'Rejection reason is required.' })

  const existing = await query('SELECT * FROM trials WHERE id::text = $1 OR ectr_id = $1', [req.params.id])
  const trialRow = existing.rows[0]
  if (!trialRow) return res.status(404).json({ message: 'Trial not found.' })
  if (trialRow.status !== 'reviewed') return res.status(400).json({ message: 'Only reviewed trials can be rejected.' })

  const result = await query(
    `UPDATE trials
     SET status = 'rejected',
         admin_comment = $1,
         rejected_at = now(),
         approved_at = NULL,
         updated_at = now()
     WHERE id = $2
     RETURNING *`,
    [reason, trialRow.id]
  )
  const trial = result.rows[0]

  const recipients = await query(
    'SELECT email FROM users WHERE id = ANY($1::uuid[])',
    [[trial.user_id, trial.assigned_reviewer_id].filter(Boolean)]
  )
  if (recipients.rowCount > 0) {
    const displayId = trial.ectr_id || trial.id
    sendEmail({
      to: recipients.rows.map((r) => r.email),
      subject: `Trial Rejected (${displayId})`,
      body: `Trial (Trial ID: ${displayId}) has been rejected by the administrator.
Reviewer comment: "${trial.reviewer_comment || 'N/A'}"
Admin note: "${reason}"

The researcher may correct the issues and resubmit; it will return to the administrator for review assignment.`
    }).catch((error) => console.error('Trial rejection email error:', error))
  }

  return res.json({ trial })
})

app.post('/api/admin/trials/:id/request-clarification', requireAuth, requireRole('super_admin', 'admin'), async (req, res) => {
  const note = String(req.body?.note || '').trim()
  if (!note) return res.status(400).json({ message: 'Clarification instructions or note is required.' })

  const reviewerId = String(req.body?.reviewerId || '').trim()
  const target = req.body?.target === 'submitter' ? 'submitter' : 'reviewer'

  const existing = await query('SELECT * FROM trials WHERE id::text = $1 OR ectr_id = $1', [req.params.id])
  const trialRow = existing.rows[0]
  if (!trialRow) return res.status(404).json({ message: 'Trial not found.' })

  if (!['reviewed', 'clarification_submitted', 'pending'].includes(trialRow.status)) {
    return res.status(400).json({ message: 'Only trials under review or awaiting decision can be requested for clarification.' })
  }

  let nextReviewerId = trialRow.assigned_reviewer_id
  let nextReviewerEmail = null
  let nextReviewerName = null

  if (reviewerId) {
    const rev = await query("SELECT id, email, profile FROM users WHERE id = $1 AND role = 'reviewer'", [reviewerId])
    if (rev.rowCount > 0) {
      nextReviewerId = rev.rows[0].id
      nextReviewerEmail = rev.rows[0].email
      nextReviewerName = rev.rows[0].profile?.fullName || nextReviewerEmail
    }
  } else if (nextReviewerId) {
    const rev = await query("SELECT id, email, profile FROM users WHERE id = $1", [nextReviewerId])
    if (rev.rowCount > 0) {
      nextReviewerEmail = rev.rows[0].email
      nextReviewerName = rev.rows[0].profile?.fullName || nextReviewerEmail
    }
  }

  const isReassigned = reviewerId && trialRow.assigned_reviewer_id && trialRow.assigned_reviewer_id !== nextReviewerId
  const cycleNum = ((trialRow.clarification_history || []).length || 0) + 1

  const adminCycleEntry = {
    cycle: cycleNum,
    cycleType: 'admin_clarification_request',
    requestedAt: new Date().toISOString(),
    adminId: req.auth.sub,
    adminEmail: req.auth.email,
    adminName: req.auth.profile?.fullName || req.auth.email,
    notes: note,
    target,
    assignedReviewerId: nextReviewerId,
    assignedReviewerEmail: nextReviewerEmail,
    assignedReviewerName: nextReviewerName,
    isReassigned
  }

  const nextStatus = target === 'submitter' ? 'clarification_requested' : 'pending'
  const grantPermission = target === 'submitter'

  const result = await query(
    `UPDATE trials
     SET status = $1,
         clarification_status = 'requested',
         clarification_permission = $2,
         admin_comment = $3,
         assigned_reviewer_id = $4,
         clarification_history = COALESCE(clarification_history, '[]'::jsonb) || $5::jsonb,
         updated_at = now()
     WHERE id = $6
     RETURNING *`,
    [
      nextStatus,
      grantPermission,
      note,
      nextReviewerId,
      JSON.stringify([adminCycleEntry]),
      trialRow.id
    ]
  )
  const trial = result.rows[0]
  const displayId = trial.ectr_id || trial.id
  const trialTitle = trial.data?.publicTitle || trial.data?.title || `Trial ${displayId}`
  const frontendUrl = String(process.env.FRONTEND_URL || 'http://localhost').replace(/\/+$/, '')

  // Email notifications
  if (nextReviewerEmail) {
    sendEmail({
      to: nextReviewerEmail,
      subject: `[ECTR] Further Clarification Requested by Admin (${displayId})`,
      body: `Administrator has requested further clarification for trial "${trialTitle}" (Trial ID: ${displayId}).\n\nAdmin note:\n"${note}"\n\nPlease log in to your reviewer dashboard at ${frontendUrl}/dashboard/reviewer to evaluate the trial.`
    }).catch((err) => console.error('Admin clarification email to reviewer error:', err))
  }

  const ownerResult = await query('SELECT email FROM users WHERE id = $1', [trial.user_id])
  const ownerEmail = ownerResult.rows[0]?.email
  if (ownerEmail && target === 'submitter') {
    sendEmail({
      to: ownerEmail,
      subject: `[ECTR] Administrative Clarification Requested (${displayId})`,
      body: `Administrator has requested further clarification for trial "${trialTitle}" (Trial ID: ${displayId}).\n\nAdmin note:\n"${note}"\n\nPlease log in at ${frontendUrl}/dashboard/user/my-trials to provide clarification responses.`
    }).catch((err) => console.error('Admin clarification email to submitter error:', err))
  }

  return res.json({ trial, message: 'Clarification request has been recorded.' })
})

app.post('/api/trials', requireAuth, requireRole('user'), async (req, res) => {
  const payload = req.body?.payload || {}
  const status = payload.status === 'draft' ? 'draft' : 'pending'
  const result = await query(
    `INSERT INTO trials (user_id, status, reviewer_comment, data, submitted_at)
     VALUES ($1, $2, '', $3::jsonb, CASE WHEN $2 = 'draft' THEN NULL ELSE now() END)
     RETURNING *`,
    [req.auth.sub, status, JSON.stringify(payload)]
  )
  const trial = result.rows[0]
  
  if (status === 'pending') {
    const admins = await query("SELECT email FROM users WHERE role = 'admin' OR role = 'super_admin'")
    const adminEmails = admins.rows.map(r => r.email)
    if (adminEmails.length > 0) {
      const displayId = trial.ectr_id || trial.id
      sendEmail({
        to: adminEmails,
        subject: `New Trial Submitted (${displayId})`,
        body: `A new trial (Trial ID: ${displayId}) has been submitted and is ready for assignment.`
      }).catch(e => console.error('Email error:', e))
    }
  }

  return res.json({ trial })
})

app.patch('/api/trials/:id', requireAuth, requireRole('user'), async (req, res) => {
  const trialId = req.params.id
  const payload = req.body?.payload || {}
  const result = await query('SELECT * FROM trials WHERE id::text = $1 OR ectr_id = $1', [trialId])
  const trial = result.rows[0]
  if (!trial) return res.status(404).json({ message: 'Trial not found.' })
  if (trial.user_id !== req.auth.sub) return res.status(403).json({ message: 'Not authorized.' })
  if (!['draft', 'approved', 'rejected'].includes(trial.status)) {
    return res.status(400).json({ message: 'Only draft, approved, or rejected trials can be updated with this action.' })
  }

  const nextStatus = trial.status === 'rejected' ? 'rejected' : trial.status === 'approved' ? 'pending' : payload.status === 'draft' ? 'draft' : 'pending'
  const merged = { ...(trial.data || {}), ...payload }
  const update = await query(
    `UPDATE trials
     SET data = $1::jsonb,
         status = $2,
         submitted_at = CASE WHEN $2 = 'pending' THEN COALESCE(submitted_at, now()) ELSE NULL END,
         updated_at = now()
     WHERE id = $3
     RETURNING *`,
    [JSON.stringify(merged), nextStatus, trial.id]
  )
  const updatedTrial = update.rows[0]
  
  if (trial.status === 'draft' && nextStatus === 'pending') {
    const admins = await query("SELECT email FROM users WHERE role = 'admin' OR role = 'super_admin'")
    const adminEmails = admins.rows.map(r => r.email)
    if (adminEmails.length > 0) {
      const displayId = updatedTrial.ectr_id || updatedTrial.id
      sendEmail({
        to: adminEmails,
        subject: `Trial Submitted (${displayId})`,
        body: `A draft trial (Trial ID: ${displayId}) has recently been finalized and submitted. Please log in to assign a reviewer.`
      }).catch(e => console.error('Email error:', e))
    }
  }

  if (trial.status === 'approved' && nextStatus === 'pending') {
    const orderedPrevious = await getOrderedPreviousReviewers(trial)
    const update = await query(
      `UPDATE trials
       SET data = $1::jsonb,
           status = 'pending',
           last_approved_data = COALESCE(last_approved_data, $4::jsonb),
           resubmission_type = 'post_approval',
           assigned_reviewer_id = NULL,
           admin_reviewing = false,
           reviewer_comment = '',
           section_comments = '[]'::jsonb,
           clarification_status = 'none',
           clarification_permission = false,
           admin_comment = '',
           approved_at = NULL,
           previous_reviewers = $2::jsonb,
           submitted_at = now(),
           updated_at = now()
       WHERE id = $3
       RETURNING *`,
      [JSON.stringify(merged), JSON.stringify(orderedPrevious), trial.id, JSON.stringify(trial.data || {})]
    )
    const updatedTrial = update.rows[0]
    const displayId = updatedTrial.ectr_id || updatedTrial.id

    const admins = await query("SELECT email FROM users WHERE role = 'admin' OR role = 'super_admin'")
    if (admins.rowCount > 0) {
      const prevReviewerLines = orderedPrevious.length > 0
        ? orderedPrevious.map(r => `  #${r.order}: ${r.reviewerName} (${r.reviewerEmail})`).join('\n')
        : '  None previously recorded.'

      sendEmail({
        to: admins.rows.map(r => r.email),
        subject: `Approved Trial Updated (${displayId}) - Assignment Required`,
        body: `An approved trial "${updatedTrial.data?.publicTitle || displayId}" (Trial ID: ${displayId}) has been updated by the researcher and requires reviewer assignment in your Admin dashboard.\n\nRecommended previous reviewers in order:\n${prevReviewerLines}`
      }).catch(e => console.error('Email error:', e))
    }

    return res.json({ trial: updatedTrial })
  }

  return res.json({ trial: updatedTrial })
})

app.get('/api/trials/me', requireAuth, requireRole('user'), async (req, res) => {
  const result = await query(
    'SELECT * FROM trials WHERE user_id = $1 ORDER BY COALESCE(submitted_at, created_at) DESC',
    [req.auth.sub]
  )
  return res.json({ trials: result.rows })
})

app.get('/api/trials/:id', requireAuth, async (req, res) => {
  const trialId = req.params.id
  const result = await query(
    `SELECT t.*,
            u.email AS researcher_email,
            COALESCE(u.profile->>'fullName', u.email) AS researcher_name,
            r.email AS assigned_reviewer_email,
            COALESCE(r.profile->>'fullName', r.email) AS assigned_reviewer_name,
            rb.email AS reviewed_by_email,
            COALESCE(rb.profile->>'fullName', rb.email) AS reviewed_by_name
     FROM trials t
     JOIN users u ON u.id = t.user_id
     LEFT JOIN users r ON r.id = t.assigned_reviewer_id
     LEFT JOIN users rb ON rb.id = t.reviewed_by
     WHERE t.id::text = $1 OR t.ectr_id = $1`,
    [trialId]
  )
  const trial = result.rows[0]
  if (!trial) return res.status(404).json({ message: 'Trial not found.' })

  const orderedPrevious = await getOrderedPreviousReviewers(trial)
  const enrichedTrial = { ...trial, ordered_previous_reviewers: orderedPrevious }

  if (req.auth.role === 'admin' || req.auth.role === 'super_admin' || trial.user_id === req.auth.sub) {
    return res.json({ trial: enrichedTrial })
  }
  if (req.auth.role === 'reviewer') {
    if (trial.assigned_reviewer_id === req.auth.sub) {
      return res.json({ trial: enrichedTrial })
    }
    return res.status(403).json({ message: 'Access denied. You only have access to trials assigned to you.' })
  }
  return res.status(403).json({ message: 'Not authorized.' })
})

app.post('/api/trials/:id/resubmit', requireAuth, requireRole('user'), async (req, res) => {
  const payload = req.body?.payload || {}
  const trialId = req.params.id
  const result = await query('SELECT * FROM trials WHERE id::text = $1 OR ectr_id = $1', [trialId])
  const trial = result.rows[0]
  if (!trial) return res.status(404).json({ message: 'Trial not found.' })
  if (trial.user_id !== req.auth.sub) return res.status(403).json({ message: 'Not authorized.' })
  if (trial.status !== 'rejected') return res.status(400).json({ message: 'Only rejected trials can be resubmitted.' })

  // Capture existing previous reviewers in chronological order before resetting assigned_reviewer_id
  const orderedPrevious = await getOrderedPreviousReviewers(trial)

  const merged = { ...(trial.data || {}), ...payload }
  const update = await query(
    `UPDATE trials
     SET data = $1::jsonb,
         status = 'pending',
         last_approved_data = $4::jsonb,
         resubmission_type = 'resubmitted',
         assigned_reviewer_id = NULL, -- Goes to ADMIN FIRST instead of reviewer!
         admin_reviewing = false, -- Reset admin self-review lock so admin can re-assign or review again
         reviewer_comment = '',
         section_comments = '[]'::jsonb,
         clarification_status = 'none',
         clarification_permission = false,
         admin_comment = '',
         submitted_at = now(),
         rejected_at = NULL,
         previous_reviewers = $3::jsonb,
         updated_at = now()
     WHERE id = $2
     RETURNING *`,
    [JSON.stringify(merged), trial.id, JSON.stringify(orderedPrevious), JSON.stringify(trial.data || {})]
  )
  const updatedTrial = update.rows[0]

  const frontendUrl = String(process.env.FRONTEND_URL || 'http://localhost').replace(/\/+$/, '')
  const trialTitle = updatedTrial.data?.publicTitle || updatedTrial.data?.title || 'Untitled Trial'
  const displayTrialId = updatedTrial.ectr_id || updatedTrial.id

  // Format previous reviewers list for Admin email notice
  const prevReviewerLines = orderedPrevious.length > 0
    ? orderedPrevious.map(r => `  #${r.order}: ${r.reviewerName} (${r.reviewerEmail})`).join('\n')
    : '  None previously recorded.'

  // NOTIFY ADMINISTRATORS FIRST: Inform admins that trial has been resubmitted and needs reviewer assignment
  try {
    const admins = await query("SELECT email FROM users WHERE role = 'admin' OR role = 'super_admin'")
    const adminEmails = admins.rows.map((r) => r.email)
    if (adminEmails.length > 0) {
      const adminEmailHtml = buildProfessionalEmailHtml({
        title: 'Trial Revised & Resubmitted for Review',
        badgeText: 'Reviewer Assignment Required',
        badgeColor: '#ea580c',
        trialTitle,
        trialId: displayTrialId,
        leadMessage: `A previously rejected clinical trial has been updated and resubmitted by the researcher. It has returned to the Administrator Pending Queue for reviewer assignment.`,
        actionNote: orderedPrevious.length > 0
          ? `Recommended previous reviewers in order: ${orderedPrevious.map(r => `#${r.order} ${r.reviewerName}`).join(', ')}. Please log in to Assign Trials to select and assign a reviewer.`
          : 'Please log in to Assign Trials to assign a reviewer to this resubmitted trial.',
        buttonLabel: 'Assign Reviewer in Admin Portal',
        buttonUrl: `${frontendUrl}/dashboard/admin/assign-trials`
      })

      sendEmail({
        to: adminEmails,
        subject: `[ECTR] Revised Trial Resubmitted (${displayTrialId}) - Assignment Required`,
        body: `A previously rejected trial "${trialTitle}" (Trial ID: ${displayTrialId}) has been revised and resubmitted by the researcher.\n\nIt is now pending in your queue for reviewer assignment.\n\nRecommended previous reviewers in order:\n${prevReviewerLines}\n\nPlease assign a reviewer at: ${frontendUrl}/dashboard/admin/assign-trials`,
        html: adminEmailHtml
      }).catch((e) => console.error('Admin resubmit email error:', e))
    }
  } catch (err) {
    console.error('Failed to notify admins on resubmit:', err)
  }

  return res.json({ trial: updatedTrial })
})

app.get('/api/reviewer/trials', requireAuth, requireRole('reviewer'), async (req, res) => {
  const status = String(req.query.status || '').trim()
  const reviewerId = req.auth.sub

  if (!status) {
    const all = await query(
      `SELECT * FROM trials
       WHERE assigned_reviewer_id = $1
         AND status IN ('pending', 'clarification_requested', 'clarification_submitted', 'reviewed', 'approved', 'rejected')
       ORDER BY COALESCE(submitted_at, created_at) DESC`,
      [reviewerId]
    )
    return res.json({ trials: all.rows })
  }

  if (status === 'pending') {
    const filtered = await query(
      `SELECT * FROM trials
       WHERE assigned_reviewer_id = $1
         AND status IN ('pending', 'clarification_requested', 'clarification_submitted')
       ORDER BY COALESCE(submitted_at, created_at) DESC`,
      [reviewerId]
    )
    return res.json({ trials: filtered.rows })
  }

  if (status === 'clarification') {
    const filtered = await query(
      `SELECT * FROM trials
       WHERE assigned_reviewer_id = $1
         AND status IN ('clarification_requested', 'clarification_submitted')
       ORDER BY COALESCE(submitted_at, created_at) DESC`,
      [reviewerId]
    )
    return res.json({ trials: filtered.rows })
  }

  if (status === 'reviewed' || status === 'approved' || status === 'rejected') {
    const filtered = await query(
      `SELECT * FROM trials
       WHERE assigned_reviewer_id = $2
         AND status = $1
       ORDER BY COALESCE(submitted_at, created_at) DESC`,
      [status, reviewerId]
    )
    return res.json({ trials: filtered.rows })
  }

  return res.status(400).json({ message: 'Invalid status filter.' })
})

app.post('/api/reviewer/trials/:id/comment', requireAuth, requireRole('reviewer', 'admin', 'super_admin'), async (req, res) => {
  const {
    sectionComments,
    comment,
    action = 'submit_to_admin',
    grantPermission = true,
    clarificationNotes = ''
  } = req.body || {}

  const existing = await query('SELECT * FROM trials WHERE id::text = $1 OR ectr_id = $1', [req.params.id])
  const trialRow = existing.rows[0]
  if (!trialRow) return res.status(404).json({ message: 'Trial not found.' })

  const isAdmin = req.auth.role === 'admin' || req.auth.role === 'super_admin'
  const isAssigned = trialRow.assigned_reviewer_id === req.auth.sub
  const isAdminReviewing = isAdmin && (trialRow.admin_reviewing || isAssigned)

  if (!isAssigned && !isAdminReviewing) {
    return res.status(403).json({ message: 'Access denied. You are not assigned to review this trial.' })
  }

  if (trialRow.status === 'approved') {
    return res.status(403).json({ message: 'This trial has already been approved by an administrator and cannot be reviewed again.' })
  }

  if (!['pending', 'clarification_submitted', 'clarification_requested'].includes(trialRow.status)) {
    return res.status(400).json({ message: 'Only trials pending review or awaiting clarification assessment can be reviewed.' })
  }

  let normalizedSections = Array.isArray(sectionComments)
    ? sectionComments
        .filter(s => s && (String(s.comment || '').trim() || String(s.userResponse || '').trim()))
        .map((s, idx) => ({
          id: s.id || `sec-${s.sectionId || idx + 1}-${Date.now()}`,
          sectionId: Number(s.sectionId) || idx + 1,
          sectionName: String(s.sectionName || `Section ${idx + 1}`).trim(),
          comment: String(s.comment || '').trim(),
          userResponse: s.userResponse ? String(s.userResponse).trim() : '',
          createdAt: s.createdAt || new Date().toISOString(),
          updatedAt: new Date().toISOString()
        }))
    : []

  if (normalizedSections.length === 0 && comment?.trim()) {
    normalizedSections.push({
      id: `sec-general-${Date.now()}`,
      sectionId: 1,
      sectionName: 'General Review',
      comment: comment.trim(),
      userResponse: '',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    })
  }

  if (normalizedSections.length === 0 && !clarificationNotes?.trim()) {
    return res.status(400).json({ message: 'Please provide at least one section review comment.' })
  }

  const reviewerSummaryText = normalizedSections
    .map(s => `[${s.sectionName}]: ${s.comment}${s.userResponse ? `\n(Submitter Clarification: ${s.userResponse})` : ''}`)
    .join('\n\n')

  const displayRowId = trialRow.ectr_id || trialRow.id
  const trialTitle = trialRow.data?.publicTitle || trialRow.data?.title || `Trial ${displayRowId}`
  const ownerResult = await query('SELECT email FROM users WHERE id = $1', [trialRow.user_id])
  const ownerEmail = ownerResult.rows[0]?.email
  const frontendUrl = String(process.env.FRONTEND_URL || 'http://localhost').replace(/\/+$/, '')

  if (action === 'request_clarification') {
    const isPermitted = grantPermission !== false
    const revUser = await query('SELECT email, profile FROM users WHERE id = $1', [req.auth.sub])
    const reviewerEmail = revUser.rows[0]?.email || ''
    const reviewerName = revUser.rows[0]?.profile?.fullName || reviewerEmail

    const cycleEntry = {
      cycle: ((trialRow.clarification_history || []).length || 0) + 1,
      cycleType: 'reviewer_request',
      requestedAt: new Date().toISOString(),
      reviewerId: req.auth.sub,
      reviewerEmail,
      reviewerName,
      notes: clarificationNotes || '',
      permissionGranted: isPermitted,
      sectionsRequested: normalizedSections.map(s => ({ sectionId: s.sectionId, sectionName: s.sectionName, comment: s.comment }))
    }

    const updated = await query(
      `UPDATE trials
       SET status = 'clarification_requested',
           clarification_status = 'requested',
           clarification_permission = $1,
           section_comments = $2::jsonb,
           reviewer_comment = $3,
           reviewed_by = $4,
           clarification_history = COALESCE(clarification_history, '[]'::jsonb) || $5::jsonb,
           updated_at = now()
       WHERE id = $6
       RETURNING *`,
      [
        isPermitted,
        JSON.stringify(normalizedSections),
        reviewerSummaryText,
        req.auth.sub,
        JSON.stringify([cycleEntry]),
        trialRow.id
      ]
    )
    const trial = updated.rows[0]
    const displayId = trial.ectr_id || trial.id

    // EMAIL NOTIFICATION: Clarification Requested (sent to submitter)
    if (ownerEmail) {
      const emailHtml = buildProfessionalEmailHtml({
        title: 'Review Clarification Requested',
        badgeText: 'Action Required',
        badgeColor: '#d97706',
        trialTitle,
        trialId: displayId,
        leadMessage: `The assigned reviewer has evaluated your clinical trial and requires further clarification on specific section(s) before it can proceed to administrative approval. ${isPermitted ? '<strong>You have been granted permission to respond directly to the reviewer\'s comments.</strong>' : ''}`,
        sectionComments: normalizedSections,
        actionNote: isPermitted
          ? 'Please log in to your ECTR dashboard and submit your clarification responses directly in My Trials.'
          : 'Please review the reviewer comments in your dashboard.',
        buttonLabel: 'Respond to Clarification',
        buttonUrl: `${frontendUrl}/dashboard/user/my-trials`
      })

      sendEmail({
        to: ownerEmail,
        subject: `[ECTR] Clarification Requested for Trial (${displayId}): ${trialTitle}`,
        body: `Clarification has been requested by the reviewer for trial "${trialTitle}" (Trial ID: ${displayId}).\n\nReviewer Comments:\n${reviewerSummaryText}\n\nLog in at ${frontendUrl}/dashboard/user/my-trials to respond.`,
        html: emailHtml
      }).catch(err => console.error('Clarification request email error:', err))
    }

    return res.json({ trial, message: 'Clarification request has been sent to the submitter.' })
  }

  // ACTION: submit_to_admin (Final comment/review completed, forward to admin)
  const isPostClarification = ['clarification_requested', 'clarification_submitted'].includes(trialRow.status)
  const revUser = await query('SELECT email, profile FROM users WHERE id = $1', [req.auth.sub])
  const reviewerEmail = revUser.rows[0]?.email || ''
  const reviewerName = revUser.rows[0]?.profile?.fullName || reviewerEmail

  const finalCycleEntry = isPostClarification ? [{
    cycle: (trialRow.clarification_history || []).length || 1,
    cycleType: 'reviewer_conclusion',
    completedAt: new Date().toISOString(),
    decision: 'Clarification concluded. Final review submitted to Admin.',
    reviewerId: req.auth.sub,
    reviewerEmail,
    reviewerName,
    finalComments: normalizedSections
  }] : []

  const updated = await query(
    `UPDATE trials
     SET status = 'reviewed',
         clarification_status = 'completed',
         section_comments = $1::jsonb,
         reviewer_comment = $2,
         reviewed_by = $3,
         clarification_history = COALESCE(clarification_history, '[]'::jsonb) || $4::jsonb,
         updated_at = now()
     WHERE id = $5
     RETURNING *`,
    [
      JSON.stringify(normalizedSections),
      reviewerSummaryText,
      req.auth.sub,
      JSON.stringify(finalCycleEntry),
      trialRow.id
    ]
  )
  const trial = updated.rows[0]
  const displayId = trial.ectr_id || trial.id

  // EMAIL NOTIFICATION: Sent to Admin (decision needed)
  const admins = await query("SELECT email FROM users WHERE role = 'admin' OR role = 'super_admin'")
  const adminEmails = admins.rows.map(r => r.email)
  if (adminEmails.length > 0) {
    const adminEmailHtml = buildProfessionalEmailHtml({
      title: 'Trial Reviewed — Decision Needed',
      badgeText: 'Awaiting Decision',
      badgeColor: '#0f766e',
      trialTitle,
      trialId: displayId,
      leadMessage: `Trial "${trialTitle}" has been reviewed by the assigned reviewer${isPostClarification ? ' (clarification process completed)' : ''} and is now awaiting your final approve/reject decision.`,
      sectionComments: normalizedSections,
      actionNote: 'Please sign in to the Admin Dashboard to review the submission and make the final determination.',
      buttonLabel: 'Open Decision Queue',
      buttonUrl: `${frontendUrl}/dashboard/admin/trial-decisions`
    })

    sendEmail({
      to: adminEmails,
      subject: `[ECTR] Trial Reviewed — Administrator Decision Needed (${displayId}): ${trialTitle}`,
      body: `Trial "${trialTitle}" (Trial ID: ${displayId}) has been reviewed and is awaiting your approve/reject decision.\n\nReviewer Comments:\n${reviewerSummaryText}\n\nReview at ${frontendUrl}/dashboard/admin/trial-decisions`,
      html: adminEmailHtml
    }).catch(err => console.error('Admin review notification error:', err))
  }

  // EMAIL NOTIFICATION: Sent to Submitter (review completed, forwarded to admin)
  if (ownerEmail) {
    const userEmailHtml = buildProfessionalEmailHtml({
      title: 'Your Clinical Trial Has Been Reviewed',
      badgeText: 'Review Completed',
      badgeColor: '#0f766e',
      trialTitle,
      trialId: displayId,
      leadMessage: `Your clinical trial has been reviewed by the assigned reviewer${isPostClarification ? ', and your clarifications were accepted' : ''}. The submission has now been forwarded to the Administrator for the final approval decision.`,
      sectionComments: normalizedSections,
      actionNote: 'You will receive an email notification as soon as the Administrator makes the final decision.',
      buttonLabel: 'View Trial Status',
      buttonUrl: `${frontendUrl}/dashboard/user/my-trials`
    })

    sendEmail({
      to: ownerEmail,
      subject: `[ECTR] Your Trial Has Been Reviewed (${displayId}): ${trialTitle}`,
      body: `Your clinical trial "${trialTitle}" (Trial ID: ${displayId}) has been reviewed and forwarded to the administrator.\n\nReviewer Comments:\n${reviewerSummaryText}`,
      html: userEmailHtml
    }).catch(err => console.error('User review notification error:', err))
  }

  return res.json({ trial, message: 'Review successfully submitted to administrator.' })
})

app.post('/api/trials/:id/clarification', requireAuth, requireRole('user'), async (req, res) => {
  try {
    const trialId = req.params.id
    const { responses = [], generalRemarks = '' } = req.body || {}

    const trialResult = await query('SELECT * FROM trials WHERE id::text = $1 OR ectr_id = $1', [trialId])
    const trial = trialResult.rows[0]
    if (!trial) return res.status(404).json({ message: 'Trial not found.' })
    if (trial.user_id !== req.auth.sub) return res.status(403).json({ message: 'Not authorized.' })
    if (trial.status !== 'clarification_requested') {
      return res.status(400).json({ message: 'Clarification is not currently requested for this trial.' })
    }
    if (!trial.clarification_permission) {
      return res.status(403).json({ message: 'Permission to enter clarification was not granted by the reviewer.' })
    }

    let normalizedResponses = []
    if (Array.isArray(responses)) {
      normalizedResponses = responses
    } else if (responses && typeof responses === 'object') {
      normalizedResponses = Object.entries(responses).map(([key, val]) => ({
        sectionId: parseInt(String(key).replace(/\D+/g, ''), 10) || 1,
        sectionName: `Section ${key}`,
        response: typeof val === 'string' ? val : (val?.response || '')
      }))
    }

    const existingSections = Array.isArray(trial.section_comments) ? trial.section_comments : []
    const updatedSections = existingSections.map(sec => {
      const match = normalizedResponses.find(r => Number(r.sectionId) === Number(sec.sectionId))
      if (match && match.response) {
        return {
          ...sec,
          userResponse: String(match.response).trim(),
          respondedAt: new Date().toISOString()
        }
      }
      return sec
    })

    for (const r of normalizedResponses) {
      if (r && r.response && !updatedSections.some(s => Number(s.sectionId) === Number(r.sectionId))) {
        updatedSections.push({
          id: `sec-${r.sectionId}-${Date.now()}`,
          sectionId: Number(r.sectionId) || 1,
          sectionName: String(r.sectionName || `Section ${r.sectionId}`).trim(),
          comment: '(Clarification response)',
          userResponse: String(r.response).trim(),
          respondedAt: new Date().toISOString()
        })
      }
    }

    const cycleNum = ((trial.clarification_history || []).length || 1)
    const cycleUpdate = [{
      cycle: cycleNum,
      cycleType: 'user_response',
      respondedAt: new Date().toISOString(),
      generalRemarks: generalRemarks || '',
      responsesCount: normalizedResponses.length,
      userResponses: normalizedResponses.map(r => ({
        sectionId: Number(r.sectionId),
        sectionName: r.sectionName || `Section ${r.sectionId}`,
        response: String(r.response || '').trim()
      }))
    }]

  const reviewerSummaryText = updatedSections
    .map(s => `[${s.sectionName}]: ${s.comment}${s.userResponse ? `\n(Submitter Clarification: ${s.userResponse})` : ''}`)
    .join('\n\n')

  const updated = await query(
    `UPDATE trials
     SET status = 'clarification_submitted',
         clarification_status = 'submitted',
         section_comments = $1::jsonb,
         reviewer_comment = $2,
         clarification_history = COALESCE(clarification_history, '[]'::jsonb) || $3::jsonb,
         updated_at = now()
     WHERE id = $4
     RETURNING *`,
    [
      JSON.stringify(updatedSections),
      reviewerSummaryText,
      JSON.stringify(cycleUpdate),
      trial.id
    ]
  )
  const updatedTrial = updated.rows[0]
  const displayTrialId = updatedTrial.ectr_id || updatedTrial.id

  // EMAIL TO REVIEWER: Submitter provided clarification responses
  if (updatedTrial.assigned_reviewer_id) {
    const rev = await query('SELECT email FROM users WHERE id = $1', [updatedTrial.assigned_reviewer_id])
    const reviewerEmail = rev.rows[0]?.email
    if (reviewerEmail) {
      const trialTitle = updatedTrial.data?.publicTitle || updatedTrial.data?.title || `Trial ${displayTrialId}`
      const frontendUrl = String(process.env.FRONTEND_URL || 'http://localhost').replace(/\/+$/, '')

      const emailHtml = buildProfessionalEmailHtml({
        title: 'Submitter Clarification Response Received',
        badgeText: 'Response Received',
        badgeColor: '#2563eb',
        trialTitle,
        trialId: displayTrialId,
        leadMessage: `The submitter has provided clarification responses for trial "${trialTitle}". Please review the responses to either finalize your review or request further clarification.`,
        sectionComments: updatedSections,
        actionNote: 'Please sign in to the Reviewer Dashboard to evaluate the response.',
        buttonLabel: 'Evaluate Response',
        buttonUrl: `${frontendUrl}/dashboard/reviewer/review/${updatedTrial.id}`
      })

      sendEmail({
        to: reviewerEmail,
        subject: `[ECTR] Submitter Responded to Clarification (${displayTrialId}): ${trialTitle}`,
        body: `The submitter has responded to your clarification request for trial "${trialTitle}" (Trial ID: ${displayTrialId}).\n\nResponses:\n${reviewerSummaryText}\n\nReview at ${frontendUrl}/dashboard/reviewer/review/${updatedTrial.id}`,
        html: emailHtml
      }).catch(err => console.error('Reviewer response email error:', err))
    }
  }

    return res.json({ trial: updatedTrial, message: 'Clarification responses submitted successfully.' })
  } catch (err) {
    console.error('Clarification submit error:', err)
    return res.status(500).json({ message: err.message || 'Clarification submission failed.' })
  }
})

app.get('/api/trials/public/approved', async (_req, res) => {
  const result = await query(
    "SELECT * FROM trials WHERE status = 'approved' ORDER BY COALESCE(approved_at, updated_at, created_at) DESC"
  )
  return res.json({ trials: result.rows.map(sanitizeTrialForPublic) })
})

app.get('/api/trials/public/approved/:id/files/:category/:index', async (req, res) => {
  const trialResult = await query("SELECT * FROM trials WHERE (id::text = $1 OR ectr_id = $1) AND status = 'approved'", [req.params.id])
  const trial = trialResult.rows[0]
  if (!trial) return res.status(404).json({ message: 'Trial not found.' })

  const file = getApprovedTrialUpload(trial, req.params.category, req.params.index)
  if (!isStoredUpload(file)) {
    return res.status(404).json({ message: 'File content is unavailable for this record.' })
  }

  const safeName = String(file.name || 'trial-upload.bin').replace(/[\r\n"]/g, '_')
  const buffer = Buffer.from(file.contentBase64, 'base64')
  res.setHeader('Content-Type', file.type || 'application/octet-stream')
  res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`)
  return res.send(buffer)
})

app.get('/api/trials/:id/files/:category/:index', requireAuth, async (req, res) => {
  const trialId = req.params.id
  const result = await query('SELECT * FROM trials WHERE id::text = $1 OR ectr_id = $1', [trialId])
  const trial = result.rows[0]
  if (!trial) return res.status(404).json({ message: 'Trial not found.' })

  let canSee = req.auth.role === 'admin' || req.auth.role === 'super_admin' || trial.user_id === req.auth.sub
  if (req.auth.role === 'reviewer' && !canSee) {
    canSee = trial.assigned_reviewer_id === req.auth.sub || trial.reviewed_by === req.auth.sub
  }

  if (!canSee) return res.status(403).json({ message: 'Not authorized to download this file.' })

  const file = getApprovedTrialUpload(trial, req.params.category, req.params.index)
  if (!isStoredUpload(file)) {
    return res.status(404).json({ message: 'File content is unavailable for this record.' })
  }

  const safeName = String(file.name || 'trial-upload.bin').replace(/[\r\n"]/g, '_')
  const buffer = Buffer.from(file.contentBase64, 'base64')
  res.setHeader('Content-Type', file.type || 'application/octet-stream')
  res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`)
  return res.send(buffer)
})

app.use((err, _req, res, _next) => {
  console.error(err)
  res.status(500).json({ message: 'Internal server error.' })
})

const port = Number(process.env.PORT || 8080)
app.listen(port, async () => {
  console.log(`CTR backend running on http://localhost:${port}`)
  try {
    const res = await query('SELECT NOW()')
    console.log(`[DB] Connection check successful. Database time: ${res.rows[0].now}`)
  } catch (error) {
    console.error('[DB] Connection check failed on startup:')
    console.error(error)
  }
})













