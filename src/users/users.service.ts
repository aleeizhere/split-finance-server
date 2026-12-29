import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { CreateUserDto } from './dto/create-user.dto';
import { PrismaService } from 'src/prisma/prisma.service';
import { compare, hash } from 'bcryptjs';
import { Prisma } from 'generated/prisma/client';
import { loginUserDto } from './dto/login-user.dto';

// signup pe banne wale account ka naam; user baad mein badal sakta hai
const FIRST_ACCOUNT_NAME = 'main';

@Injectable()
export class UsersService {
  constructor(private readonly prismaService: PrismaService) {}

  async create(createUserDto: CreateUserDto) {
    const { email, name, password, currencyId } = createUserDto;
    const passwordHash = await hash(password, 10);

    try {
      const user = await this.prismaService.user.create({
        data: {
          email,
          name,
          password: passwordHash,
          // user aur us ka pehla account ek saath: ya dono banein, ya koi bhi nahi
          accounts: { create: { accountName: FIRST_ACCOUNT_NAME, currencyId } },
        },
        omit: { password: true },
      });
      return user;
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('Email already in use');
      }
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2003'
      ) {
        throw new BadRequestException('Currency not found');
      }
      throw error;
    }
  }

  async login(loginUserDto: loginUserDto) {
    const { email, password } = loginUserDto;

    if (!email || !password) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const user = await this.prismaService.user.findUnique({
      where: { email },
    });

    if (!user) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const isPasswordValid = await compare(password, user.password);
    if (!isPasswordValid) {
      throw new UnauthorizedException('Invalid email or password');
    }

    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { password: _password, ...safeUser } = user;
    return safeUser;
  }

  findAll() {
    return `This action returns all users`;
  }

  findOne(id: number) {
    return `This action returns a #${id} user`;
  }

  async findById(id: string) {
    return await this.prismaService.user.findUnique({
      where: { id },
      omit: { password: true },
    });
  }

  // update(id: number, updateUserDto: UpdateUserDto) {
  //   return `This action updates a #${id} user`;
  // }

  remove(id: number) {
    return `This action removes a #${id} user`;
  }
}
