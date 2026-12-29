import texture01 from '../../assets/covers/texture-01.jpg'
import texture02 from '../../assets/covers/texture-02.jpg'
import texture03 from '../../assets/covers/texture-03.jpg'
import texture04 from '../../assets/covers/texture-04.jpg'
import texture05 from '../../assets/covers/texture-05.jpg'
import texture06 from '../../assets/covers/texture-06.jpg'
import texture07 from '../../assets/covers/texture-07.jpg'
import texture08 from '../../assets/covers/texture-08.jpg'
import texture09 from '../../assets/covers/texture-09.jpg'
import texture10 from '../../assets/covers/texture-10.jpg'
import texture11 from '../../assets/covers/texture-11.jpg'
import texture12 from '../../assets/covers/texture-12.jpg'
import texture13 from '../../assets/covers/texture-13.jpg'
import texture14 from '../../assets/covers/texture-14.jpg'

const textures: ReadonlyArray<number> = [
  texture01,
  texture02,
  texture03,
  texture04,
  texture05,
  texture06,
  texture07,
  texture08,
  texture09,
  texture10,
  texture11,
  texture12,
  texture13,
  texture14,
]

export const textureAt = (index: number): number => textures[index] ?? texture01
