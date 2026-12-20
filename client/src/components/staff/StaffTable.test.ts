import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import StaffTable from './StaffTable.vue'

// Mock Auth Store
const mockHasPermission = vi.fn((perm: string) => perm === 'users.update' || perm === 'users.delete')
vi.mock('@/stores/auth.store', () => ({
  useAuthStore: () => ({
    hasPermission: mockHasPermission
  })
}))

// Mock Role Store
vi.mock('@/stores/role.store', () => ({
  useRoleStore: () => ({
    roles: [],
    fetchRoles: vi.fn()
  })
}))

// Mock Staff Store
const mockSendPortalInvite = vi.fn()
vi.mock('@/stores/staff.store', () => ({
  useStaffStore: () => ({
    sendPortalInvite: mockSendPortalInvite
  })
}))

describe('StaffTable', () => {
  const dummyUsuarios = [
    {
      _id: 'usr-123456',
      rut: '12.345.678-9',
      firstName: 'JUAN',
      lastName: 'PEREZ',
      email: 'juan@hospital.cl',
      phone: '+56912345678',
      city: 'Santiago',
      address: 'Calle 1',
      isActive: true,
      positionId: { name: 'Enfermero' },
      roleId: { name: 'Usuario' }
    }
  ]

  const dummyLoginUser = {
    _id: 'admin-1',
    role: { level: 100 }
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mockHasPermission.mockImplementation(
      (perm: string) => perm === 'users.update' || perm === 'users.delete'
    )
    mockSendPortalInvite.mockReset()
  })

  it('renders staff information correctly', () => {
    const wrapper = mount(StaffTable, {
      props: {
        usuarios: dummyUsuarios,
        loginUser: dummyLoginUser
      }
    })

    expect(wrapper.text()).toContain('12.345.678-9')
    expect(wrapper.text()).toContain('Juan P.')
    expect(wrapper.text()).toContain('juan@hospital.cl')
  })

  it('does NOT render legacy btn-ficha', () => {
    const wrapper = mount(StaffTable, {
      props: {
        usuarios: dummyUsuarios,
        loginUser: dummyLoginUser
      }
    })

    expect(wrapper.find('.btn-ficha').exists()).toBe(false)
  })

  it('emits "editar" when edit button is clicked', async () => {
    const wrapper = mount(StaffTable, {
      props: {
        usuarios: dummyUsuarios,
        loginUser: dummyLoginUser
      }
    })

    const editBtn = wrapper.find('.btn-edit')
    expect(editBtn.exists()).toBe(true)
    await editBtn.trigger('click')

    expect(wrapper.emitted('editar')).toBeTruthy()
    expect(wrapper.emitted('editar')![0]).toEqual([dummyUsuarios[0]])
  })

  it('emits "detalle" when history button is clicked', async () => {
    const wrapper = mount(StaffTable, {
      props: {
        usuarios: dummyUsuarios,
        loginUser: dummyLoginUser
      }
    })

    const historyBtn = wrapper.find('.btn-history')
    expect(historyBtn.exists()).toBe(true)
    await historyBtn.trigger('click')

    expect(wrapper.emitted('detalle')).toBeTruthy()
    expect(wrapper.emitted('detalle')![0]).toEqual([dummyUsuarios[0]])
  })

  describe('Enviar acceso PWA', () => {
    it('renders "Enviar acceso PWA" button when canEdit, isActive and valid phone are true', () => {
      const wrapper = mount(StaffTable, {
        props: {
          usuarios: dummyUsuarios,
          loginUser: dummyLoginUser
        }
      })

      const inviteBtn = wrapper.find('.btn-portal-invite')
      expect(inviteBtn.exists()).toBe(true)
      expect(inviteBtn.attributes('title')).toBe('Enviar acceso PWA')
    })

    it('hides "Enviar acceso PWA" button when user is inactive', () => {
      const wrapper = mount(StaffTable, {
        props: {
          usuarios: [{ ...dummyUsuarios[0], isActive: false }],
          loginUser: dummyLoginUser
        }
      })

      expect(wrapper.find('.btn-portal-invite').exists()).toBe(false)
    })

    it('hides "Enviar acceso PWA" button when user has no valid phone', () => {
      const wrapper = mount(StaffTable, {
        props: {
          usuarios: [
            { ...dummyUsuarios[0], _id: 'usr-no-phone', phone: '' },
            { ...dummyUsuarios[0], _id: 'usr-short-phone', phone: '123' }
          ],
          loginUser: dummyLoginUser
        }
      })

      expect(wrapper.findAll('.btn-portal-invite')).toHaveLength(0)
    })

    it('hides "Enviar acceso PWA" button when missing users.update permission', () => {
      mockHasPermission.mockReturnValue(false)
      const wrapper = mount(StaffTable, {
        props: {
          usuarios: dummyUsuarios,
          loginUser: dummyLoginUser
        }
      })

      expect(wrapper.find('.btn-portal-invite').exists()).toBe(false)
    })

    it('hides "Enviar acceso PWA" button when hierarchy level is insufficient', () => {
      const wrapper = mount(StaffTable, {
        props: {
          usuarios: [
            {
              ...dummyUsuarios[0],
              roleId: { name: 'Jefe', level: 80 }
            }
          ],
          loginUser: { _id: 'coord-1', role: { level: 50 } }
        }
      })

      expect(wrapper.find('.btn-portal-invite').exists()).toBe(false)
    })

    it('calls staffStore.sendPortalInvite, disables only that row button while sending, and shows success feedback', async () => {
      let resolveInvite!: (val: { success: boolean; message: string }) => void
      mockSendPortalInvite.mockReturnValue(
        new Promise((resolve) => {
          resolveInvite = resolve
        })
      )

      const secondUser = {
        ...dummyUsuarios[0],
        _id: 'usr-654321',
        rut: '98.765.432-1'
      }

      const wrapper = mount(StaffTable, {
        props: {
          usuarios: [dummyUsuarios[0], secondUser],
          loginUser: dummyLoginUser
        }
      })

      const buttons = wrapper.findAll('.btn-portal-invite')
      expect(buttons).toHaveLength(2)

      await buttons[0].trigger('click')

      expect(mockSendPortalInvite).toHaveBeenCalledTimes(1)
      expect(mockSendPortalInvite).toHaveBeenCalledWith('usr-123456')
      expect((buttons[0].element as HTMLButtonElement).disabled).toBe(true)
      expect((buttons[1].element as HTMLButtonElement).disabled).toBe(false)

      resolveInvite({ success: true, message: 'Invitación enviada por WhatsApp.' })
      await flushPromises()

      expect((buttons[0].element as HTMLButtonElement).disabled).toBe(false)
      expect(wrapper.text()).toContain('Invitación enviada por WhatsApp.')
    })

    it('shows cooldown error feedback when backend responds 429', async () => {
      mockSendPortalInvite.mockRejectedValue({
        success: false,
        status: 429,
        message: 'Debes esperar 15 minutos antes de reenviar la invitación.'
      })

      const wrapper = mount(StaffTable, {
        props: {
          usuarios: dummyUsuarios,
          loginUser: dummyLoginUser
        }
      })

      const inviteBtn = wrapper.find('.btn-portal-invite')
      await inviteBtn.trigger('click')
      await flushPromises()

      expect((inviteBtn.element as HTMLButtonElement).disabled).toBe(false)
      expect(wrapper.text()).toContain('Debes esperar 15 minutos antes de reenviar la invitación.')
    })
  })
})
