import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import StaffSelectionModal from './StaffSelectionModal.vue'
import { useStaffStore } from '@/stores/staff.store'
import type { IStaff } from '@/types/staff.types'

function buildStaff(
  id: string,
  firstName: string,
  lastName: string,
  rut: string,
  isActive = true
): IStaff {
  return {
    _id: id,
    rut,
    firstName,
    lastName,
    email: `${firstName.toLowerCase()}@hospital.cl`,
    isActive,
    roleId: { _id: 'role-1', name: 'Funcionario', level: 10 },
    positionId: { _id: 'pos-1', name: 'Enfermero/a' }
  }
}

describe('StaffSelectionModal.vue', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('pagina con limit <= 100, concatena todas las páginas y permite filtrar personal de la página 2', async () => {
    const staffStore = useStaffStore()

    const page1Staff = [
      buildStaff('u1', 'Ana', 'Perez', '11.111.111-1'),
      buildStaff('u2', 'Bruno', 'Diaz', '12.222.222-2')
    ]
    const page2Staff = [
      buildStaff('u3', 'Carla', 'Mendez', '13.333.333-3'),
      buildStaff('u4', 'Inactivo', 'Oculto', '14.444.444-4', false)
    ]

    const fetchSpy = vi
      .spyOn(staffStore, 'fetchPaginated')
      .mockResolvedValueOnce({
        staff: page1Staff,
        pagination: {
          currentPage: 1,
          totalPages: 2,
          totalItems: 4,
          itemsPerPage: 100
        }
      })
      .mockResolvedValueOnce({
        staff: page2Staff,
        pagination: {
          currentPage: 2,
          totalPages: 2,
          totalItems: 4,
          itemsPerPage: 100
        }
      })

    const wrapper = mount(StaffSelectionModal, {
      props: {
        visible: true,
        title: 'Seleccionar Reemplazante'
      }
    })

    await flushPromises()

    expect(fetchSpy).toHaveBeenCalledTimes(2)
    expect(fetchSpy).toHaveBeenNthCalledWith(1, { page: 1, limit: 100 })
    expect(fetchSpy).toHaveBeenNthCalledWith(2, { page: 2, limit: 100 })
    for (const call of fetchSpy.mock.calls) {
      expect(call[0].limit).toBeLessThanOrEqual(100)
    }

    // Todos los usuarios activos de ambas páginas están visibles y el inactivo queda excluido
    expect(wrapper.text()).toContain('Ana Perez')
    expect(wrapper.text()).toContain('Bruno Diaz')
    expect(wrapper.text()).toContain('Carla Mendez')
    expect(wrapper.text()).not.toContain('Inactivo Oculto')

    // Filtrar por nombre encuentra a la funcionaria proveniente de página 2
    const nombreInput = wrapper.find('input[placeholder="Buscar por Nombre"]')
    await nombreInput.setValue('Carla')

    expect(wrapper.text()).toContain('Carla Mendez')
    expect(wrapper.text()).not.toContain('Ana Perez')

    wrapper.unmount()
  })

  it('respeta el tope defensivo de 20 páginas si el servidor informa un totalPages mayor', async () => {
    const staffStore = useStaffStore()

    const fetchSpy = vi.spyOn(staffStore, 'fetchPaginated').mockImplementation(({ page, limit }) => {
      return Promise.resolve({
        staff: [buildStaff(`u-${page}`, `Nombre${page}`, 'Apellido', `10.000.${page}-K`)],
        pagination: {
          currentPage: page,
          totalPages: 50,
          totalItems: 5000,
          itemsPerPage: limit
        }
      })
    })

    const wrapper = mount(StaffSelectionModal, {
      props: {
        visible: true
      }
    })

    await flushPromises()

    expect(fetchSpy).toHaveBeenCalledTimes(20)
    for (const call of fetchSpy.mock.calls) {
      expect(call[0].limit).toBeLessThanOrEqual(100)
    }

    wrapper.unmount()
  })
})
