// Usage (local development only; the password ends up in your shell history):
//   npm run create-admin -- --email admin@example.com --username admin \
//        --fullName "Site Admin" --password 'Str0ngPassw0rd'
import { parseArgs } from 'node:util';
import bcrypt from 'bcryptjs';
import { env } from '../src/config/env.js';
import { connectDb, disconnectDb } from '../src/config/db.js';
import { User } from '../src/modules/users/user.model.js';
import { ROLE } from '../src/modules/users/user.constants.js';
import { registerBodySchema } from '../src/modules/auth/auth.validator.js';

const { values } = parseArgs({
  options: {
    email: { type: 'string' },
    username: { type: 'string' },
    password: { type: 'string' },
    fullName: { type: 'string' },
  },
});

// Same rules as normal registration.
const parsed = registerBodySchema.safeParse(values);
if (!parsed.success) {
  console.error('Invalid input:');
  for (const issue of parsed.error.issues) {
    console.error(` - ${issue.path.join('.') || '(root)'}: ${issue.message}`);
  }
  process.exit(1);
}

try {
  await connectDb();
  const { email, username, password, fullName } = parsed.data;
  const passwordHash = await bcrypt.hash(password, env.BCRYPT_ROUNDS);
  const user = await User.create({ email, username, passwordHash, fullName, role: ROLE.ADMIN });
  console.log(`Created ADMIN account: ${user.email} (${user.username})`);
} catch (err) {
  if (err?.code === 11000) console.error('A user with that email or username already exists.');
  else console.error(err.message);
  process.exitCode = 1;
} finally {
  await disconnectDb();
}