import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { Config } from '../config';
import { AppError } from '../errors';
import { Role, User, UserDoc } from '../models/user.model';
import { LoginInput, RegisterInput } from '../schemas';

export interface AuthUser {
  id: string;
  role: Role;
}

export interface AuthResult {
  token: string;
  user: { id: string; name: string; email: string; role: Role };
}

export class AuthService {
  constructor(private readonly config: Config) {}

  async register(input: RegisterInput): Promise<AuthResult> {
    const email = input.email.toLowerCase();
    if (await User.exists({ email })) {
      throw new AppError(409, 'EMAIL_TAKEN', 'An account with this email already exists');
    }
    const passwordHash = await bcrypt.hash(input.password, this.config.BCRYPT_ROUNDS);
    const user = await User.create({ name: input.name, email, passwordHash, role: input.role });
    return this.result(user);
  }

  async login(input: LoginInput): Promise<AuthResult> {
    const user = await User.findOne({ email: input.email.toLowerCase() });
    // Same error whether the email or the password is wrong, so accounts cannot be enumerated.
    if (!user || !(await bcrypt.compare(input.password, user.passwordHash))) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
    }
    return this.result(user);
  }

  /** Returns the authenticated user if the token is valid and unexpired, otherwise null. */
  verify(token: string): AuthUser | null {
    try {
      const payload = jwt.verify(token, this.config.JWT_SECRET, { algorithms: ['HS256'] }) as jwt.JwtPayload;
      return { id: String(payload.sub), role: payload.role as Role };
    } catch {
      return null;
    }
  }

  private result(user: UserDoc): AuthResult {
    const token = jwt.sign({ role: user.role }, this.config.JWT_SECRET, {
      subject: user._id.toString(),
      expiresIn: this.config.JWT_TTL_SECONDS,
      algorithm: 'HS256',
    });
    return { token, user: { id: user._id.toString(), name: user.name, email: user.email, role: user.role } };
  }
}
