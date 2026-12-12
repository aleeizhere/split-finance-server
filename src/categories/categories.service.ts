import { ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from 'generated/prisma/client';
import { PrismaService } from 'src/prisma/prisma.service';
import { CreateCategoryDto } from './dto/create-category.dto';

@Injectable()
export class CategoriesService {
  constructor(private readonly prismaService: PrismaService) {}

  async findAll() {
    return await this.prismaService.category.findMany({
      // system categories (e.g. ACCOUNT_MERGE) sirf andar use hoti hain, client ko nahi dikhani
      where: { isSystem: false },
      select: { id: true, name: true, key: true, isSystem: true },
      orderBy: { name: 'asc' },
    });
  }

  async create(createCategoryDto: CreateCategoryDto) {
    const { name, key } = createCategoryDto;
    try {
      return await this.prismaService.category.create({
        // client se bani category kabhi system category nahi hoti
        data: { name, key, isSystem: false },
        select: { id: true, name: true, key: true, isSystem: true },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('A category with this key already exists');
      }
      throw error;
    }
  }
}
