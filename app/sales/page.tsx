"use client"

import * as XLSX from "xlsx"

import { Fragment, useEffect, useState, useMemo, useRef } from "react"
// Customer filter state for sales orders
import { salesOrdersApi, SalesOrder, SalesOrderItem, customersApi, Customer, timeSlotsApi, itemsApi, locationsApi, Location, usersApi, User, accountingReportsApi, routesApi, Route, stockApi, paymentTypesApi, PaymentType } from "@/lib/api"

// Extended Customer interface with routes
interface CustomerWithRoutes extends Customer {
  routes?: Array<{
    id: number
    routeName: string
    days: string[]
  }>
}


import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { ERPLayout } from "@/components/layouts/erp-layout"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Calendar } from "@/components/ui/calendar"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { Plus, Search, MoreHorizontal, ShoppingCart, TrendingUp, Clock, CheckCircle, Eye, Edit, Trash2, CircleDot, Send, Truck, CheckCircle2, Package, AlertTriangle, HourglassIcon, ChevronsUpDown, Check, X, FileDown, Loader2, CalendarIcon, Users, List, ChevronDown, ChevronRight } from "lucide-react"
import { CustomerSelect } from "@/components/customer/customer-select"
import { format } from "date-fns"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog"
import { toastr } from "@/lib/toastr"
import { sendSalesOrderSMS } from "@/lib/sms"
import { Switch } from "@/components/ui/switch"
import { cn } from "@/lib/utils"

// Helper function to calculate discountedAmount, excludingTaxAmount, and total
const calculateItemTotals = (
  quantity: number,
  sellingPrice: number,
  discountPercentage: number,
  isTaxItem: boolean,
  isTaxInvoice: boolean,
  taxRate: number = 0.18
) => {
  // Calculate discounted amount
  const discountedAmount = sellingPrice * ((discountPercentage || 0) / 100)

  // Calculate amount after discount
  const afterDiscount = sellingPrice - discountedAmount

  // Calculate excluding tax amount
  const excludingTaxAmount = isTaxItem
    ? afterDiscount / (1 + taxRate)
    : afterDiscount

  // Calculate total (quantity * excluding tax amount)
  const total = quantity * excludingTaxAmount

  return {
    discountedAmount: Number(discountedAmount),
    afterDiscount: Number(afterDiscount),
    excludingTaxAmount: Number(excludingTaxAmount),
    total: Number(total)
  }
}

// Helper function to calculate free issue quantity based on item promotion rules
const calculateFreeIssueQty = (itemObj: any, qty: number): number => {
  if (!itemObj || !qty || qty <= 0) return 0
  const item = itemObj.item || itemObj.Item || itemObj
  if (!item || !item.isFreeIssue) return 0
  const triggerQty = Number(item.freeIssuePerCount) || 0
  const freeQty = Number(item.freeIssueCount) || 0
  if (triggerQty <= 0 || freeQty <= 0 || qty < triggerQty) return 0
  return Math.floor(qty / triggerQty) * freeQty
}

interface CustomerOrderGroup {
  key: string
  customerId: number
  customerName: string
  customerType: string
  customerAddress?: string
  contactNumber: string
  orderCount: number
  pendingCount: number
  approvedCount: number
  rejectedCount: number
  cancelledCount: number
  deliveredCount: number
  totalAmount: number
  latestOrderDate: string
  orders: SalesOrder[]
}

const groupOrdersByCustomer = (orders: SalesOrder[]): CustomerOrderGroup[] => {
  const map = new Map<string, CustomerOrderGroup>()

  orders.forEach((order) => {
    const customerId = Number(order.customerId || 0)
    const customerName = order.customerName?.trim() || `Customer #${customerId || "Unknown"}`
    const key = customerId > 0 ? `id_${customerId}` : `name_${customerName.toLowerCase()}`

    if (!map.has(key)) {
      map.set(key, {
        key,
        customerId,
        customerName,
        customerType: order.customerType || "",
        customerAddress: order.deliveryAddress || order.Customer?.address || "",
        contactNumber: order.contactNumber || order.Customer?.contactNumber || "",
        orderCount: 0,
        pendingCount: 0,
        approvedCount: 0,
        rejectedCount: 0,
        cancelledCount: 0,
        deliveredCount: 0,
        totalAmount: 0,
        latestOrderDate: "",
        orders: [],
      })
    }

    const group = map.get(key)!
    if (!group.customerAddress && (order.deliveryAddress || order.Customer?.address)) {
      group.customerAddress = order.deliveryAddress || order.Customer?.address || ""
    }
    if (!group.contactNumber && (order.contactNumber || order.Customer?.contactNumber)) {
      group.contactNumber = order.contactNumber || order.Customer?.contactNumber || ""
    }
    group.orderCount += 1
    group.totalAmount += Number(order.totalAmount ?? 0)
    group.orders.push(order)

    if (order.status === "Pending") group.pendingCount += 1
    else if (order.status === "Approved") group.approvedCount += 1
    else if (order.status === "Rejected") group.rejectedCount += 1
    else if (order.status === "Cancelled") group.cancelledCount += 1

    if (order.deliveryOrderStatus === "Delivered") {
      group.deliveredCount += 1
    }

    const dateVal = order.orderDate || order.createdAt || ""
    const dateMs = dateVal ? new Date(dateVal).getTime() || 0 : 0
    const currentLatestMs = group.latestOrderDate ? new Date(group.latestOrderDate).getTime() || 0 : 0
    if (dateVal && dateMs >= currentLatestMs) {
      group.latestOrderDate = dateVal
    }
  })

  return Array.from(map.values())
}

export default function SalesPage() {
  const [searchTerm, setSearchTerm] = useState("")
  const [searchCustomerId, setSearchCustomerId] = useState("ALL")
  const [searchSalesPersonId, setSearchSalesPersonId] = useState("ALL")
  const [searchRouteId, setSearchRouteId] = useState("ALL")
  const [searchIsTaxInvoice, setSearchIsTaxInvoice] = useState("ALL")
  const [searchPaymentTypeId, setSearchPaymentTypeId] = useState("ALL")
  const [searchStatus, setSearchStatus] = useState("ALL")
  const [searchDeliveryOrderStatus, setSearchDeliveryOrderStatus] = useState("ALL")
  const [startDate, setStartDate] = useState<Date | undefined>(undefined)
  const [endDate, setEndDate] = useState<Date | undefined>(undefined)
  const [datePreset, setDatePreset] = useState("ALL")

  const handleDatePresetChange = (preset: string) => {
    setDatePreset(preset)
    setCurrentPage(1)
    const now = new Date()
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())

    if (preset === "TODAY") {
      setStartDate(today)
      setEndDate(today)
    } else if (preset === "YESTERDAY") {
      const yesterday = new Date(today)
      yesterday.setDate(today.getDate() - 1)
      setStartDate(yesterday)
      setEndDate(yesterday)
    } else if (preset === "THIS_WEEK") {
      const day = today.getDay()
      const diffToMon = day === 0 ? -6 : 1 - day
      const startOfWeek = new Date(today)
      startOfWeek.setDate(today.getDate() + diffToMon)
      setStartDate(startOfWeek)
      setEndDate(today)
    } else if (preset === "THIS_MONTH") {
      const startOfMonth = new Date(today.getFullYear(), today.getMonth(), 1)
      setStartDate(startOfMonth)
      setEndDate(today)
    } else if (preset === "ALL") {
      setStartDate(undefined)
      setEndDate(undefined)
    }
  }

  const handleStartDateChange = (d?: Date) => {
    setStartDate(d)
    setDatePreset(d ? "CUSTOM" : (endDate ? "CUSTOM" : "ALL"))
    setCurrentPage(1)
  }

  const handleEndDateChange = (d?: Date) => {
    setEndDate(d)
    setDatePreset(d ? "CUSTOM" : (startDate ? "CUSTOM" : "ALL"))
    setCurrentPage(1)
  }
  const [routes, setRoutes] = useState<Route[]>([])
  const [paymentTypes, setPaymentTypes] = useState<PaymentType[]>([])
  const [salesOrders, setSalesOrders] = useState<SalesOrder[]>([])   // current page rows
  const [totalOrders, setTotalOrders] = useState(0)                   // server total count
  const [totalPages, setTotalPages] = useState(1)
  const [summaryData, setSummaryData] = useState({
    totalAmount: 0,
    totalApprovedCount: 0,
    totalApprovedAmount: 0,
    totalPendingCount: 0,
    totalPendingAmount: 0,
    totalDeliveredCount: 0,
    totalDeliveredAmount: 0,
  })
  const [customers, setCustomers] = useState<CustomerWithRoutes[]>([])
  const [availableItems, setAvailableItems] = useState<any[]>([])
  const [selectedCustomer, setSelectedCustomer] = useState<any>(null)
  const [currentLocation, setCurrentLocation] = useState<Location | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [salesPersons, setSalesPersons] = useState<User[]>([])
  const [customerOutstanding, setCustomerOutstanding] = useState<any>(null)
  const [isCheckingLimit, setIsCheckingLimit] = useState(false)
  const [exporting, setExporting] = useState(false)

  // Time slots for delivery scheduling
  const [timeSlots, setTimeSlots] = useState<any[]>([])

  // View mode and customer-wise states
  const [viewMode, setViewMode] = useState<"list" | "customer">("list")
  const [customerWiseOrders, setCustomerWiseOrders] = useState<SalesOrder[]>([])
  const [customerWiseLoading, setCustomerWiseLoading] = useState(false)
  const [expandedCustomers, setExpandedCustomers] = useState<Record<string, boolean>>({})
  const [customerSortBy, setCustomerSortBy] = useState<"orders_desc" | "orders_asc" | "amount_desc" | "name_asc" | "latest">("orders_desc")
  const listRequestIdRef = useRef(0)
  const customerRequestIdRef = useRef(0)

  // Pagination states
  const [currentPage, setCurrentPage] = useState(1)
  const [itemsPerPage, setItemsPerPage] = useState(10)

  // Dialog state
  const [openDialog, setOpenDialog] = useState(false)
  const [viewDialogOpen, setViewDialogOpen] = useState(false)
  const [itemPopoverOpen, setItemPopoverOpen] = useState<number | null>(null)
  const getToday = () => {
    const d = new Date()
    // Use local timezone to get today's date in YYYY-MM-DD format
    const year = d.getFullYear()
    const month = String(d.getMonth() + 1).padStart(2, '0')
    const day = String(d.getDate()).padStart(2, '0')
    const todayString = `${year}-${month}-${day}`
    return todayString
  }
  const [newOrder, setNewOrder] = useState({
    customerId: "",
    routeId: "",
    idSalesPerson: "",
    isDelivery: true,
    orderDate: getToday(),
    deliveryDate: "",
    deliveryAddress: "",
    poNumber: "",
    dispatchDate: "",
    timeSlot: "",
    items: [] as SalesOrderItem[],
    isTaxInvoice: false,
  })

  const [viewOrder, setViewOrder] = useState<SalesOrder | null>(null)
  const [editOrder, setEditOrder] = useState<SalesOrder | null>(null)

  const getActiveFilterParams = () => ({
    search: searchTerm || undefined,
    customerId: searchCustomerId !== "ALL" ? searchCustomerId : undefined,
    salesPersonId: searchSalesPersonId !== "ALL" ? searchSalesPersonId : undefined,
    routeId: searchRouteId !== "ALL" ? searchRouteId : undefined,
    isTaxInvoice: searchIsTaxInvoice !== "ALL" ? searchIsTaxInvoice : undefined,
    paymentTypeId: searchPaymentTypeId !== "ALL" ? searchPaymentTypeId : undefined,
    status: searchStatus !== "ALL" ? searchStatus : undefined,
    deliveryOrderStatus: searchDeliveryOrderStatus !== "ALL" ? searchDeliveryOrderStatus : undefined,
    startDate: startDate ? format(startDate, "yyyy-MM-dd") : undefined,
    endDate: endDate ? format(endDate, "yyyy-MM-dd") : undefined,
  })

  const applySummaryFromResponse = (result: any) => {
    setTotalOrders(result.pagination?.total ?? result.data?.length ?? 0)
    if (result.summary) {
      setSummaryData({
        totalAmount: result.summary.totalAmount || 0,
        totalApprovedCount: result.summary.totalApprovedCount || 0,
        totalApprovedAmount: result.summary.totalApprovedAmount || 0,
        totalPendingCount: result.summary.totalPendingCount || 0,
        totalPendingAmount: result.summary.totalPendingAmount || 0,
        totalDeliveredCount: result.summary.totalDeliveredCount || 0,
        totalDeliveredAmount: result.summary.totalDeliveredAmount || 0,
      })
    }
  }

  // ── Server-side paginated fetch (for All Orders view) ────────────────────
  const fetchPaginatedOrders = async () => {
    const reqId = ++listRequestIdRef.current
    setLoading(true)
    setError("")
    try {
      const result = await salesOrdersApi.getAll({
        page: currentPage,
        limit: itemsPerPage,
        ...getActiveFilterParams(),
      })
      if (reqId !== listRequestIdRef.current) return
      setSalesOrders(result.data)
      setTotalPages(result.pagination.totalPages)
      applySummaryFromResponse(result)
    } catch (err: any) {
      if (reqId !== listRequestIdRef.current) return
      setError(err.message || "Failed to load orders")
    } finally {
      if (reqId === listRequestIdRef.current) {
        setLoading(false)
      }
    }
  }

  // ── Full filtered fetch (for Customer-Wise grouped view) ─────────────────
  const fetchCustomerWiseOrders = async () => {
    const reqId = ++customerRequestIdRef.current
    setCustomerWiseLoading(true)
    setError("")
    try {
      const result = await salesOrdersApi.getAll({
        ...getActiveFilterParams(),
      })
      if (reqId !== customerRequestIdRef.current) return
      setCustomerWiseOrders(result.data)
      applySummaryFromResponse(result)
    } catch (err: any) {
      if (reqId !== customerRequestIdRef.current) return
      setError(err.message || "Failed to load customer-wise orders")
    } finally {
      if (reqId === customerRequestIdRef.current) {
        setCustomerWiseLoading(false)
      }
    }
  }

  const fetchOrders = async () => {
    if (viewMode === "customer") {
      await fetchCustomerWiseOrders()
    } else {
      await fetchPaginatedOrders()
    }
  }

  useEffect(() => {
    fetchOrders()
  }, [viewMode, currentPage, itemsPerPage, searchTerm, searchCustomerId, searchSalesPersonId, searchRouteId, searchIsTaxInvoice, searchPaymentTypeId, searchStatus, searchDeliveryOrderStatus, startDate, endDate])

  const customerGroups = useMemo(() => {
    const groups = groupOrdersByCustomer(customerWiseOrders)
    return groups.sort((a, b) => {
      switch (customerSortBy) {
        case "orders_asc":
          return a.orderCount - b.orderCount || a.customerName.localeCompare(b.customerName)
        case "amount_desc":
          return b.totalAmount - a.totalAmount || b.orderCount - a.orderCount
        case "name_asc":
          return a.customerName.localeCompare(b.customerName)
        case "latest": {
          const tA = a.latestOrderDate ? new Date(a.latestOrderDate).getTime() || 0 : 0
          const tB = b.latestOrderDate ? new Date(b.latestOrderDate).getTime() || 0 : 0
          return tB - tA || b.orderCount - a.orderCount
        }
        case "orders_desc":
        default:
          return b.orderCount - a.orderCount || b.totalAmount - a.totalAmount || a.customerName.localeCompare(b.customerName)
      }
    })
  }, [customerWiseOrders, customerSortBy])

  const customerWiseTotals = useMemo(() => {
    return customerGroups.reduce(
      (acc, g) => {
        acc.orderCount += g.orderCount
        acc.pendingCount += g.pendingCount
        acc.approvedCount += g.approvedCount
        acc.deliveredCount += g.deliveredCount
        acc.cancelledRejectedCount += g.cancelledCount + g.rejectedCount
        acc.totalAmount += g.totalAmount
        return acc
      },
      {
        orderCount: 0,
        pendingCount: 0,
        approvedCount: 0,
        deliveredCount: 0,
        cancelledRejectedCount: 0,
        totalAmount: 0,
      }
    )
  }, [customerGroups])

  const toggleCustomerExpanded = (key: string) => {
    setExpandedCustomers((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  const allCustomersExpanded =
    customerGroups.length > 0 && customerGroups.every((g) => Boolean(expandedCustomers[g.key]))

  const toggleExpandAllCustomers = () => {
    if (allCustomersExpanded) {
      setExpandedCustomers({})
    } else {
      const next: Record<string, boolean> = {}
      customerGroups.forEach((g) => {
        next[g.key] = true
      })
      setExpandedCustomers(next)
    }
  }

  // Fetch routes list for filter
  useEffect(() => {
    routesApi.getAll<Route>()
      .then((data: any) => {
        setRoutes(Array.isArray(data) ? data : data?.data || [])
      })
      .catch((err: any) => {
        console.error("Failed to load routes:", err)
        setRoutes([])
      })
  }, [])

  // Fetch payment types list for filter
  useEffect(() => {
    paymentTypesApi.getAll()
      .then((data: any) => {
        const list = Array.isArray(data) ? data : data?.data || []
        setPaymentTypes(list.filter((pt: PaymentType) => pt.isActive !== false))
      })
      .catch((err: any) => {
        console.error("Failed to load payment types:", err)
        setPaymentTypes([])
      })
  }, [])

  // Fetch customers for order dialog
  useEffect(() => {
    customersApi.getAll()
      .then((data: any[]) => setCustomers(data as CustomerWithRoutes[]))
      .catch((err: any) => console.error("Failed to load customers:", err))
  }, [])

  // Fetch current location to get tax rate
  useEffect(() => {
    locationsApi.getAll()
      .then((locations: Location[]) => {
        // Get the first active location or the first location
        const location = locations.find(l => l.isActive) || locations[0]
        setCurrentLocation(location || null)
      })
      .catch((err: any) => console.error("Failed to load location:", err))
  }, [])

  // Fetch sales persons list
  useEffect(() => {
    usersApi.getSalesPersons()
      .then((data) => {
        setSalesPersons(data || [])
      })
      .catch((err) => {
        console.error("Failed to load sales persons:", err)
        setSalesPersons([])
      })
  }, [])

  // Fetch available items when customer changes
  useEffect(() => {
    if (newOrder.customerId) {
      const customer = customers.find((c: CustomerWithRoutes) => String(c.id) === newOrder.customerId)

      // Fetch both category discounts AND outstanding balance
      setIsCheckingLimit(true)
      Promise.all([
        customersApi.getCategoryDiscounts(Number(newOrder.customerId)),
        accountingReportsApi.getCustomerOutstanding({ customerId: newOrder.customerId })
      ])
        .then(([discounts, outstandingData]) => {
          const outstanding = outstandingData.customerOutstanding?.[0] || null
          setSelectedCustomer(customer ? { ...customer, CategoryDiscounts: discounts } : null)
          setCustomerOutstanding(outstanding)
        })
        .catch(err => {
          console.error("Failed to load customer details:", err)
          setSelectedCustomer(customer || null)
        })
        .finally(() => setIsCheckingLimit(false))

      const locationId = localStorage.getItem("selectedLocationId") || 1

      // Helper to check if item is a finished good (not raw material and allowed for direct sale)
      const isFinishedItem = (item: any) => {
        if (!item) return false;
        if (item.isProductionRawMaterial) return false;
        if (item.doNotAllowDirectSale) return false;
        return true;
      };

      // Get customer-specific items, default finished items, and stock data
      Promise.all([
        salesOrdersApi.getItemsByCustomer(Number(newOrder.customerId), Number(locationId) || 1),
        itemsApi.getFinishedGoods(),
        stockApi.getAll({ locationId: Number(locationId) || 1 }).catch(() => ({ success: false, data: [] }))
      ])
        .then(([customerItems, defaultItems, stockResponse]) => {
          const customerItemsData = (customerItems?.data || []).filter((ci: any) => isFinishedItem(ci.item));
          const rawDefaultItems = Array.isArray(defaultItems) ? defaultItems : (defaultItems as any)?.data || [];
          const defaultItemsData = rawDefaultItems.filter((di: any) => isFinishedItem(di));

          // Map store stock (excluding lorry stock and unassigned rows)
          const rawStockData = stockResponse?.success && Array.isArray(stockResponse?.data)
            ? stockResponse.data
            : Array.isArray(stockResponse) ? stockResponse : [];
          const storeStockMap: Record<number, number> = {};
          rawStockData.forEach((s: any) => {
            if (s.storeId !== null && !s.lorryId) {
              const itemId = Number(s.itemId);
              if (itemId) {
                storeStockMap[itemId] = (storeStockMap[itemId] || 0) + Number(s.availableQty || 0);
              }
            }
          });

          // Helper to normalize availability from default item payloads and storeStockMap
          const normalizeAvailability = (di: any) => {
            const itemId = di.id || di.itemId;
            const storeQty = storeStockMap[itemId];
            const stockQty = storeQty !== undefined ? storeQty : (di.availability?.totalAvailableQuantity ?? di.qty ?? di.item?.qty ?? 0);
            const finalQty = Math.max(0, Number(stockQty) || 0);

            return {
              totalAvailableQuantity: finalQty,
              totalWeight: di.availability?.totalWeight ?? di.totalWeight ?? 0,
              totalStockRecords: di.availability?.totalStockRecords ?? (storeQty !== undefined ? 1 : 0),
              hasStock: finalQty > 0,
              allowsNegativeStock: !!(di.availability?.allowsNegativeStock || di.allowsMinus)
            };
          };

          // Override customer-specific items availability with true store stock
          const updatedCustomerItems = customerItemsData.map((ci: any) => {
            const itemId = ci.item?.id;
            const storeQty = storeStockMap[itemId];
            const currentQty = storeQty !== undefined ? storeQty : (ci.availability?.totalAvailableQuantity || 0);
            const finalQty = Math.max(0, Number(currentQty) || 0);
            return {
              ...ci,
              availability: {
                ...(ci.availability || {}),
                totalAvailableQuantity: finalQty,
                hasStock: finalQty > 0
              }
            };
          });

          if (updatedCustomerItems.length > 0) {
            // Create a Set of item IDs that the customer already has specific settings for
            const customerItemIds = new Set(updatedCustomerItems.map((ci: any) => ci.item.id));

            // Format default items to match the customer-items structure expected by the UI
            const defaultItemsToAdd = defaultItemsData
              .filter((di: any) => !customerItemIds.has(di.id))
              .map((di: any) => ({
                item: {
                  id: di.id,
                  name: di.name,
                  barcode: di.barcode,
                  sku: di.sku,
                  unit: di.unit,
                  weight: di.weight,
                  sellingPrice: di.sellingPrice,
                  Category: di.Category,
                  isTaxInclusive: di.isTaxInclusive,
                  isFreeIssue: di.isFreeIssue,
                  freeIssuePerCount: di.freeIssuePerCount,
                  freeIssueCount: di.freeIssueCount
                },
                availability: normalizeAvailability(di),
                customerItemCode: {
                  code: di.sku || 'N/A' // Prefer SKU
                }
              }));

            // Combine customer-specific items with remaining default items
            setAvailableItems([...updatedCustomerItems, ...defaultItemsToAdd]);
            console.log("Loaded items:", updatedCustomerItems.length, "customer-specific and", defaultItemsToAdd.length, "default items");
          } else {
            // If no customer-specific items, use all default items with their default codes and availability
            const itemsWithDefaultCodes = defaultItemsData.map((di: any) => ({
              item: {
                id: di.id,
                name: di.name,
                barcode: di.barcode,
                sku: di.sku,
                unit: di.unit,
                weight: di.weight,
                sellingPrice: di.sellingPrice,
                Category: di.Category,
                isTaxInclusive: di.isTaxInclusive,
                isFreeIssue: di.isFreeIssue,
                freeIssuePerCount: di.freeIssuePerCount,
                freeIssueCount: di.freeIssueCount
              },
              availability: normalizeAvailability(di),
              customerItemCode: {
                code: di.sku || 'N/A' // Prefer SKU
              }
            }));
            setAvailableItems(itemsWithDefaultCodes);
            console.log("No customer-specific items found, using", itemsWithDefaultCodes.length, "default items");
          }
        })
        .catch((err: Error) => {
          console.error("Failed to load items:", err)
          // On error, try to fetch default items as fallback
          Promise.all([
            itemsApi.getFinishedGoods(),
            stockApi.getAll({ locationId: Number(locationId) || 1 }).catch(() => ({ success: false, data: [] }))
          ])
            .then(([defaultItems, stockResponse]) => {
              const rawDefaultItems = Array.isArray(defaultItems) ? defaultItems : (defaultItems as any)?.data || [];
              const defaultItemsData = rawDefaultItems.filter((di: any) => isFinishedItem(di));
              const rawStockData = stockResponse?.success && Array.isArray(stockResponse?.data)
                ? stockResponse.data
                : Array.isArray(stockResponse) ? stockResponse : [];
              const storeStockMap: Record<number, number> = {};
              rawStockData.forEach((s: any) => {
                if (s.storeId !== null && !s.lorryId) {
                  const itemId = Number(s.itemId);
                  if (itemId) {
                    storeStockMap[itemId] = (storeStockMap[itemId] || 0) + Number(s.availableQty || 0);
                  }
                }
              });

              const defaultItemsWithCodes = defaultItemsData.map((di: any) => {
                const storeQty = storeStockMap[di.id];
                const finalQty = storeQty !== undefined ? storeQty : 0;
                return {
                  item: {
                    id: di.id,
                    name: di.name,
                    barcode: di.barcode,
                    sku: di.sku,
                    unit: di.unit,
                    weight: di.weight,
                    sellingPrice: di.sellingPrice,
                    Category: di.Category,
                    isTaxInclusive: di.isTaxInclusive
                  },
                  availability: {
                    totalAvailableQuantity: finalQty,
                    totalWeight: di.weight || 0,
                    totalStockRecords: storeQty !== undefined ? 1 : 0,
                    hasStock: finalQty > 0,
                    allowsNegativeStock: false
                  },
                  customerItemCode: {
                    code: di.sku || 'N/A'
                  }
                };
              });
              setAvailableItems(defaultItemsWithCodes);
              console.log("Loaded", defaultItemsWithCodes.length, "default items as fallback");
            })
            .catch((fallbackErr: Error) => {
              console.error("Failed to load default items:", fallbackErr)
              setAvailableItems([])
            })
        })
    } else {
      setAvailableItems([])
      setSelectedCustomer(null)
    }
  }, [newOrder.customerId, customers])

  // Clear items when customer changes
  useEffect(() => {
    setNewOrder((prev) => ({ ...prev, items: [], deliveryDate: "", dispatchDate: "", timeSlot: "" }))
    setCustomerOutstanding(null)
    setError("")
  }, [newOrder.customerId])

  // Helper function to get valid delivery dates based on customer's route days
  const getValidDeliveryDates = (customerId: string) => {
    if (!customerId) return []

    const customer = customers.find(c => String(c.id) === customerId)

    if (customer?.type !== "Supermarket" || !newOrder.isDelivery) {
      // Non-Supermarket customers can select any date starting from today
      const validDates = []
      const today = new Date()
      today.setHours(0, 0, 0, 0)

      // Get next 30 days as valid delivery dates for non-supermarket customers
      for (let i = 0; i <= 30; i++) {
        const date = new Date(today)
        date.setDate(date.getDate() + i)

        const dayName = date.toLocaleDateString('en-US', { weekday: 'long' })

        // Use local timezone to format date as YYYY-MM-DD
        const year = date.getFullYear()
        const month = String(date.getMonth() + 1).padStart(2, '0')
        const day = String(date.getDate()).padStart(2, '0')
        const dateString = `${year}-${month}-${day}`

        validDates.push({
          date: dateString,
          dayName,
          formatted: date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
        })
      }

      return validDates
    }

    // Supermarket logic - use route-based delivery dates
    if (!customer?.routes || customer.routes.length === 0) return []

    const route = customer.routes[0] // Get first route
    if (!route?.days || route.days.length === 0) return []

    const validDates = []
    const today = new Date()
    today.setHours(0, 0, 0, 0)

    // First check if today is a valid delivery day
    const todayDayName = today.toLocaleDateString('en-US', { weekday: 'long' })
    if (route.days.includes(todayDayName)) {
      const year = today.getFullYear()
      const month = String(today.getMonth() + 1).padStart(2, '0')
      const day = String(today.getDate()).padStart(2, '0')
      const dateString = `${year}-${month}-${day}`
      validDates.push({
        date: dateString,
        dayName: todayDayName,
        formatted: today.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
      })
    }

    // Get next 60 days to find valid delivery dates
    for (let i = 1; i <= 60; i++) {
      const date = new Date(today)
      date.setDate(date.getDate() + i)

      const dayName = date.toLocaleDateString('en-US', { weekday: 'long' })

      if (route.days.includes(dayName)) {
        // Use local timezone to format date as YYYY-MM-DD
        const year = date.getFullYear()
        const month = String(date.getMonth() + 1).padStart(2, '0')
        const day = String(date.getDate()).padStart(2, '0')
        const dateString = `${year}-${month}-${day}`

        validDates.push({
          date: dateString,
          dayName,
          formatted: date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
        })
      }
    }

    return validDates
  }

  const isFilterActive = Boolean(
    searchTerm ||
    searchCustomerId !== "ALL" ||
    searchSalesPersonId !== "ALL" ||
    searchRouteId !== "ALL" ||
    searchIsTaxInvoice !== "ALL" ||
    searchPaymentTypeId !== "ALL" ||
    searchStatus !== "ALL" ||
    searchDeliveryOrderStatus !== "ALL" ||
    startDate ||
    endDate ||
    datePreset !== "ALL"
  )

  const clearFilters = () => {
    setSearchTerm("")
    setSearchCustomerId("ALL")
    setSearchSalesPersonId("ALL")
    setSearchRouteId("ALL")
    setSearchIsTaxInvoice("ALL")
    setSearchPaymentTypeId("ALL")
    setSearchStatus("ALL")
    setSearchDeliveryOrderStatus("ALL")
    setDatePreset("ALL")
    setStartDate(undefined)
    setEndDate(undefined)
    setCurrentPage(1)
  }

  const getTotalPages = () => totalPages

  const handlePageChange = (page: number) => {
    setCurrentPage(page)
  }

  const handleItemsPerPageChange = (value: string) => {
    setItemsPerPage(parseInt(value))
    setCurrentPage(1)
  }

  // Results Summary Component
  const ResultsSummary = () => {
    const startIndex = totalOrders === 0 ? 0 : (currentPage - 1) * itemsPerPage + 1
    const endIndex = Math.min(currentPage * itemsPerPage, totalOrders)

    return (
      <div className="flex items-center justify-between text-xs text-muted-foreground py-2 border-t">
        <span>
          Showing {startIndex}-{endIndex} of {totalOrders} orders
        </span>
        {isFilterActive && (
          <span className="flex items-center">
            <Search className="mr-1 h-3 w-3" />
            Filters active
          </span>
        )}
      </div>
    )
  }

  // Pagination Component
  const PaginationControls = () => {
    const total = getTotalPages()
    if (total <= 1) return null

    const getVisiblePages = () => {
      const delta = 2
      const range = []
      const rangeWithDots = []

      for (let i = Math.max(2, currentPage - delta); i <= Math.min(total - 1, currentPage + delta); i++) {
        range.push(i)
      }

      if (currentPage - delta > 2) {
        rangeWithDots.push(1, '...')
      } else {
        rangeWithDots.push(1)
      }

      rangeWithDots.push(...range)

      if (currentPage + delta < total - 1) {
        rangeWithDots.push('...', total)
      } else {
        rangeWithDots.push(total)
      }

      return rangeWithDots
    }

    return (
      <div className="flex items-center justify-between py-4">
        <div className="flex items-center space-x-2">
          <span className="text-sm text-gray-700">Show</span>
          <Select value={itemsPerPage.toString()} onValueChange={handleItemsPerPageChange}>
            <SelectTrigger className="w-20 h-8">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="5">5</SelectItem>
              <SelectItem value="10">10</SelectItem>
              <SelectItem value="25">25</SelectItem>
              <SelectItem value="50">50</SelectItem>
              <SelectItem value="100">100</SelectItem>
            </SelectContent>
          </Select>
          <span className="text-sm text-gray-700">entries</span>
        </div>

        <div className="flex items-center space-x-1">
          <Button
            variant="outline"
            size="sm"
            onClick={() => handlePageChange(1)}
            disabled={currentPage === 1}
            className="h-8 w-8 p-0"
          >
            {'<<'}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => handlePageChange(currentPage - 1)}
            disabled={currentPage === 1}
            className="h-8 w-8 p-0"
          >
            {'<'}
          </Button>

          {getVisiblePages().map((page, index) => (
            <Button
              key={index}
              variant={page === currentPage ? "default" : "outline"}
              size="sm"
              onClick={() => typeof page === 'number' && handlePageChange(page)}
              disabled={typeof page !== 'number'}
              className="h-8 w-8 p-0"
            >
              {page}
            </Button>
          ))}

          <Button
            variant="outline"
            size="sm"
            onClick={() => handlePageChange(currentPage + 1)}
            disabled={currentPage === total}
            className="h-8 w-8 p-0"
          >
            {'>'}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => handlePageChange(total)}
            disabled={currentPage === total}
            className="h-8 w-8 p-0"
          >
            {'>>'}
          </Button>
        </div>
      </div>
    )
  }

  // Create new sales order
  const handleCreateOrder = async () => {
    // Validate required fields
    if (!newOrder.customerId) {
      setError("Please select a customer.")
      return
    }
    if (!newOrder.orderDate || !newOrder.deliveryDate || !newOrder.deliveryAddress) {
      setError("Please fill all required fields.")
      return
    }
    if (newOrder.items.length === 0) {
      setError("Please add at least one item to the order.")
      return
    }
    // Validate Credit Limit
    if (customerOutstanding?.creditExceeded) {
      const errorMsg = `Cannot create order: Customer '${customerOutstanding.customerName}' has exceeded their credit limit of LKR ${parseFloat(customerOutstanding.creditLimit).toLocaleString()}. Current Outstanding: LKR ${parseFloat(customerOutstanding.totalOutstanding).toLocaleString()}`
      setError(errorMsg)
      toastr.error("Credit Limit Exceeded")
      return
    }
    // Validate dispatchDate for delivery orders
    if (newOrder.isDelivery && !newOrder.dispatchDate) {
      setError("Please select a dispatch date for delivery orders.")
      return
    }
    // Validate each item
    for (const item of newOrder.items) {
      if (!item.itemId || !item.qty || item.qty < 1) {
        setError("Please fill all required fields in Order Items.")
        return
      }
    }
    // Calculate totalAmount and taxAmount using helper function
    let totalAmount = 0;
    let totalTaxAmount = 0;
    const taxRateValue = currentLocation ? parseFloat(currentLocation.taxRate) / 100 : 0.18;

    const itemsWithTax = newOrder.items.map(item => {
      const selectedItem = availableItems.find(ai => ai.item.id === item.itemId)
      const sellingPrice = selectedItem?.item?.sellingPrice || 0
      const isTaxItem = item.isTaxItem || selectedItem?.item?.isTaxInclusive || false

      // Calculate item totals using helper function
      const itemTotals = calculateItemTotals(
        item.qty,
        sellingPrice,
        item.discount || 0,
        isTaxItem,
        newOrder.isTaxInvoice,
        taxRateValue
      )

      // Calculate tax for this item (use total which already includes qty)
      const taxForItem = Number(itemTotals.total) * Number(taxRateValue)

      totalAmount += Number(itemTotals.total)
      totalTaxAmount += Number(taxForItem)

      return {
        itemId: item.itemId,
        code: selectedItem?.customerItemCode?.code || selectedItem?.item?.sku || 'N/A',
        qty: item.qty,
        price: sellingPrice,
        discount: item.discount || 0,
        isTaxItem: isTaxItem,
        freeIssueQty: calculateFreeIssueQty(selectedItem, item.qty),
        taxAmount: Number(taxForItem),
        discountedAmount: Number(itemTotals.afterDiscount), // ??? why this use afterDiscount ? 
        excludingTaxAmount: Number(itemTotals.excludingTaxAmount),
        total: Number(itemTotals.total),
      }
    })

    setLoading(true)
    setError("")
    try {
      const createdOrder = await toastr.promise(
        salesOrdersApi.create({
          isAlreadyApproved: false,
          orderNumber: "", // Let backend generate order number
          customerId: Number(newOrder.customerId),
          routeId: Number(newOrder.routeId),
          idSalesPerson: Number(newOrder.idSalesPerson) || 0,
          isDelivery: newOrder.isDelivery,
          orderDate: newOrder.orderDate,
          deliveryDate: newOrder.deliveryDate,
          dispatchDate: newOrder.isDelivery ? newOrder.dispatchDate : newOrder.deliveryDate,
          deliveryAddress: newOrder.deliveryAddress,
          poNumber: newOrder.poNumber,
          timeSlot: newOrder.timeSlot,
          items: itemsWithTax,
          totalWeight: 0,
          isTaxInvoice: newOrder.isTaxInvoice,
          taxRate: currentLocation ? Number(currentLocation.taxRate) : 0,
          taxAmount: Number(totalTaxAmount),
          subTotal: Number(totalAmount),
          totalAmount: Number(totalAmount + totalTaxAmount),
        }),
        {
          loading: "Creating new sales order...",
          success: "Sales order created successfully!",
          error: "Failed to create sales order"
        }
      )
      setOpenDialog(false)
      // Reload orders
      await fetchOrders()
    } catch (err: any) {
      setError(err.message || "Failed to create order")
    } finally {
      setLoading(false)
    }
  }

  // Edit order handler
  const handleEditOrder = async () => {
    if (!editOrder) return
    // Calculate totalWeight, totalAmount and tax amounts
    let totalWeight = 0;
    let totalAmount = 0;
    let totalTaxAmount = 0;
    const taxRate = editOrder.taxRate ? Number(editOrder.taxRate.toString()) / 100 : 0.18;

    const updatedItems = editOrder.items.map(item => {
      const unitWeight = item?.item?.weight || item?.Item?.weight || 1;
      const isTaxItem = item.isTaxItem || item.item?.isTaxInclusive || item.Item?.isTaxInclusive || false;

      // Calculate item totals using helper function
      const itemTotals = calculateItemTotals(
        item.qty,
        item.price,
        item.discount || 0,
        isTaxItem,
        editOrder.isTaxInvoice || false,
        taxRate
      )

      // Calculate tax for this item (use total which already includes qty)
      const taxForItem = itemTotals.total * taxRate;

      totalWeight += item.qty * unitWeight;
      totalAmount += Number(itemTotals.total);
      totalTaxAmount += Number(taxForItem);

      return {
        itemId: item.itemId,
        code: item?.customerItemCode?.code || item?.item?.sku || item?.Item?.sku || "",
        qty: item.qty,
        price: item.price,
        isTaxItem: isTaxItem,
        freeIssueQty: calculateFreeIssueQty(item, item.qty),
        discount: item.discount || 0,
        taxAmount: Number(taxForItem),
        discountedAmount: Number(itemTotals.afterDiscount),
        excludingTaxAmount: Number(itemTotals.excludingTaxAmount),
        total: Number(itemTotals.total)
      };
    });

    setLoading(true)
    setError("")
    try {
      await toastr.promise(
        salesOrdersApi.update(editOrder.id!, {
          orderNumber: editOrder.orderNumber,
          customerId: editOrder.customerId,
          idSalesPerson: editOrder.idSalesPerson,
          routeId: editOrder.routeId,
          isDelivery: editOrder.isDelivery,
          orderDate: editOrder.orderDate,
          deliveryDate: editOrder.deliveryDate,
          dispatchDate: editOrder.dispatchDate,
          timeSlot: editOrder.timeSlot,
          deliveryAddress: editOrder.deliveryAddress,
          poNumber: editOrder.poNumber,
          items: updatedItems,
          totalWeight,
          isTaxInvoice: editOrder.isTaxInvoice || false,
          taxRate: editOrder.taxRate ? Number(editOrder.taxRate.toString()) : 0,
          taxAmount: Number(totalTaxAmount),
          subTotal: Number(totalAmount),
          totalAmount: Number(totalAmount + totalTaxAmount),
        }),
        {
          loading: `Updating ${editOrder.orderNumber}...`,
          success: `${editOrder.orderNumber} updated successfully!`,
          error: `Failed to update ${editOrder.orderNumber}`
        }
      )

      setEditOrder(null)
      await fetchOrders()
    } catch (err: any) {
      setError(err.message || "Failed to update order")
    } finally {
      setLoading(false)
    }
  }

  const findOrderById = (orderId: number) =>
    salesOrders.find(o => o.id === orderId) || customerWiseOrders.find(o => o.id === orderId)

  // Delete order handler
  const handleDeleteOrder = async (orderId: number) => {
    const orderToDelete = findOrderById(orderId)
    const orderNumber = orderToDelete?.orderNumber || `Order #${orderId}`

    setLoading(true)
    setError("")

    try {
      await toastr.promise(
        salesOrdersApi.remove(orderId),
        {
          loading: `Deleting ${orderNumber}...`,
          success: `${orderNumber} deleted successfully!`,
          error: `Failed to delete ${orderNumber}`
        }
      )
      await fetchOrders()
    } catch (err: any) {
      setError(err.message || "Failed to delete order")
    } finally {
      setLoading(false)
    }
  }

  // Approve/Reject order handler
  const handleApproveRejectOrder = async (orderId: number, status: "Approved" | "Rejected") => {
    const orderToUpdate = findOrderById(orderId)
    const orderNumber = orderToUpdate?.orderNumber || `Order #${orderId}`

    setLoading(true)
    setError("")

    try {
      await toastr.promise(
        salesOrdersApi.approveReject(orderId, status),
        {
          loading: `${status === "Approved" ? "Approving" : "Rejecting"} ${orderNumber}...`,
          success: `${orderNumber} ${status.toLowerCase()} successfully!`,
          error: `Failed to ${status.toLowerCase()} ${orderNumber}`
        }
      )
      setViewOrder(null)
      await fetchOrders()
    } catch (err: any) {
      setError(err.message || `Failed to ${status.toLowerCase()} order`)
    } finally {
      setLoading(false)
    }
  }

  const handleCancelOrder = async (orderId: number) => {
    const orderToUpdate = findOrderById(orderId)
    const orderNumber = orderToUpdate?.orderNumber || `Order #${orderId}`

    setLoading(true)
    setError("")

    try {
      await salesOrdersApi.cancel(orderId)
      toastr.success(`${orderNumber} cancelled successfully!`)
      setViewOrder(null)
      await fetchOrders()
    } catch (err: any) {
      const errorMessage = err?.error || err?.message || "Failed to cancel order"
      setError(errorMessage)
      toastr.error(errorMessage)
    } finally {
      setLoading(false)
    }
  }

  const getStatusBadge = (status: string) => {
    switch (status) {
      case "Pending":
        return (
          <Badge variant="secondary" className="bg-gray-100 text-gray-800">
            Pending
          </Badge>
        )
      case "Approved":
        return (
          <Badge variant="secondary" className="bg-green-100 text-green-800">
            Approved
          </Badge>
        )
      case "Dispatched":
        return (
          <Badge variant="secondary" className="bg-indigo-100 text-indigo-800">
            Dispatched
          </Badge>
        )
      case "Scheduled":
        return (
          <Badge variant="secondary" className="bg-blue-100 text-blue-800">
            Scheduled
          </Badge>
        )
      case "In Transit":
        return (
          <Badge variant="secondary" className="bg-yellow-100 text-yellow-800">
            In Transit
          </Badge>
        )
      case "Finalized":
        return (
          <Badge variant="secondary" className="bg-purple-100 text-purple-800">
            Finalized
          </Badge>
        )
      case "Delivered":
        return (
          <Badge variant="default" className="bg-green-600 text-white">
            Delivered
          </Badge>
        )
      case "Cancelled":
        return <Badge variant="destructive">Cancelled</Badge>
      default:
        return <Badge variant="outline">{status}</Badge>
    }
  }

  const getStatusIcon = (status: string) => {
    switch (status) {
      case "Pending":
        return <CircleDot className="h-4 w-4 text-gray-500" />
      case "Approved":
        return <CheckCircle className="h-4 w-4 text-green-500" />
      case "Dispatched":
        return <Send className="h-4 w-4 text-indigo-500" />
      case "Scheduled":
        return <Clock className="h-4 w-4 text-blue-500" />
      case "In Transit":
        return <Truck className="h-4 w-4 text-yellow-500" />
      case "Finalized":
        return <CheckCircle2 className="h-4 w-4 text-purple-500" />
      case "Delivered":
        return <Package className="h-4 w-4 text-green-600" />
      case "Failed":
        return <AlertTriangle className="h-4 w-4 text-red-500" />
      default:
        return <HourglassIcon className="h-4 w-4 text-gray-400" />
    }
  }

  const getPaymentStatusBadge = (status: string) => {
    switch (status) {
      case "Paid":
        return (
          <Badge variant="default" className="bg-green-600">
            Paid
          </Badge>
        )
      case "Pending":
        return <Badge variant="secondary">Pending</Badge>
      case "Overdue":
        return <Badge variant="destructive">Overdue</Badge>
      default:
        return <Badge variant="outline">{status}</Badge>
    }
  }

  // Helper to format dates
  const formatDate = (dateStr: string) => {
    if (!dateStr) return "-"
    try {
      return format(new Date(dateStr), "yyyy-MM-dd")
    } catch {
      return dateStr
    }
  }

  // Calculate month-over-month sales growth
  const calculateMonthOverMonthGrowth = () => {
    const now = new Date()
    const currentMonth = now.getMonth()
    const currentYear = now.getFullYear()

    // Get first day of current month
    const currentMonthStart = new Date(currentYear, currentMonth, 1)
    // Get first day of next month (end of current month)
    const currentMonthEnd = new Date(currentYear, currentMonth + 1, 1)

    // Get first day of previous month
    const previousMonthStart = new Date(currentYear, currentMonth - 1, 1)
    // Get first day of current month (end of previous month)
    const previousMonthEnd = new Date(currentYear, currentMonth, 1)

    // Calculate current month sales
    const currentMonthSales = salesOrders
      .filter(order => {
        const orderDate = new Date(order.orderDate)
        return orderDate >= currentMonthStart && orderDate < currentMonthEnd
      })
      .reduce((sum, order) => sum + (order.totalAmount ?? 0), 0)

    // Calculate previous month sales
    const previousMonthSales = salesOrders
      .filter(order => {
        const orderDate = new Date(order.orderDate)
        return orderDate >= previousMonthStart && orderDate < previousMonthEnd
      })
      .reduce((sum, order) => sum + (order.totalAmount ?? 0), 0)

    // Calculate percentage change
    if (previousMonthSales === 0) {
      return currentMonthSales > 0 ? "New sales this month!" : "No data"
    }

    const percentageChange = ((currentMonthSales - previousMonthSales) / previousMonthSales) * 100
    const sign = percentageChange >= 0 ? "+" : ""

    return `${sign}${percentageChange.toFixed(1)}% from last month`
  }

  // Ensure all logic is above this line and no stray code before return
  const renderOrderDeliveryBadges = (order: SalesOrder) => {
    const routeName = order.Route?.routeName || routes.find(r => String(r.id) === String(order.routeId))?.routeName
    return (
      <div className="flex items-center gap-1 flex-wrap">
        <span className={`px-1.5 py-0.5 rounded text-xs font-medium ${order.isDelivery
          ? 'bg-green-100 text-green-700'
          : 'bg-blue-100 text-blue-700'
          }`}>
          {order.isDelivery ? 'Delivery' : 'Pickup'}
        </span>
        {routeName && (
          <span className="px-1.5 py-0.5 rounded text-xs font-medium bg-purple-100 text-purple-700">
            {routeName}
          </span>
        )}
      </div>
    )
  }

  const renderPaymentTypeBadges = (order: SalesOrder) => {
    const breakdown = order.paymentBreakdown || []
    if (breakdown.length === 0) {
      return (
        <Badge variant="outline" className="text-[11px] font-normal text-muted-foreground border-slate-200 bg-slate-50">
          Unpaid
        </Badge>
      )
    }

    return (
      <div className="flex items-center gap-1 flex-wrap">
        {breakdown.map((b) => {
          const lower = (b.paymentTypeName || "").toLowerCase()
          const colorClass = lower.includes("cash")
            ? "bg-emerald-50 text-emerald-700 border-emerald-200"
            : lower.includes("cheque") || lower.includes("check")
              ? "bg-amber-50 text-amber-700 border-amber-200"
              : "bg-blue-50 text-blue-700 border-blue-200"
          return (
            <Badge
              key={b.paymentTypeId}
              variant="outline"
              className={cn("text-[11px] font-medium px-1.5 py-0", colorClass)}
              title={`Paid: LKR ${Number(b.amount || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
            >
              {b.paymentTypeName}
            </Badge>
          )
        })}
      </div>
    )
  }

  const renderOrderActions = (order: SalesOrder) => (
    <div className="flex items-center space-x-2">
      <Button className="h-8 w-8" variant="outline" size="sm" onClick={() => setViewOrder(order)}>
        <Eye className="h-4 w-4 text-blue-700" />
      </Button>

      {(order.status === "Pending" || order.status === "Processing") && (
        <Button className="h-8 w-8" variant="outline" size="sm" onClick={() => setEditOrder(order)}>
          <Edit className="h-4 w-4" />
        </Button>
      )}
      {(order.status === "Pending" || order.status === "Processing" || order.status === "Cancelled") && (
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="outline" size="sm" className="h-8 w-8 hover:bg-red-50 hover:border-red-200">
              <Trash2 className="h-4 w-4 text-red-600" />
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle className="text-red-600">Delete Sales Order</AlertDialogTitle>
              <AlertDialogDescription>
                Are you sure you want to delete <strong>{order.orderNumber}</strong>?
                <br />
                <br />
                {order.status === "Processing" && (
                  <div className="text-orange-600 font-medium mb-2">
                    ⚠️ Warning: This order is currently being processed.
                  </div>
                )}
                This action cannot be undone and will permanently remove:
                <ul className="list-disc list-inside mt-2 space-y-1">
                  <li>Order details and items</li>
                  <li>Customer delivery information</li>
                  <li>All associated order data</li>
                </ul>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction
                onClick={() => handleDeleteOrder(order.id)}
                className="bg-red-600 hover:bg-red-700 focus:ring-red-500"
                disabled={loading}
              >
                {loading ? "Deleting..." : "Delete Order"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </div>
  )

  // ── Export filtered sales orders to Excel ───────────────────────────────
  const exportSalesOrdersExcel = async () => {
    try {
      setExporting(true)
      // Fetch all filtered rows (no limit)
      const result = await salesOrdersApi.getAll({
        ...getActiveFilterParams(),
      })
      const orders = result.data

      const now = new Date()
      const dateStr = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`

      const wb = XLSX.utils.book_new()

      // ── Sheet 1: Orders Summary ──────────────────────────────────────────
      const summaryHeader = [
        "Order #", "Invoice Type", "Customer", "Customer Address", "Contact Number", "Route", "Type", "Delivery?",
        "Order Date", "Delivery Date", "Dispatch Date",
        "Sales Person", "PO Number",
        "Total Items", "Total Qty",
        "Sub Total (LKR)", "Tax Amount (LKR)", "Total Amount (LKR)",
        "Payment Type(s)", "Paid Amount (LKR)",
        "SO Status", "DO Status",
      ]
      const summaryRows: any[][] = [summaryHeader]
      orders.forEach((o) => {
        const customerObj = customers.find(c => String(c.id) === String(o.customerId))
        const customerAddress = o.deliveryAddress || customerObj?.address || o.Customer?.address || ""
        const contactNumber = o.contactNumber || customerObj?.contactNumber || o.Customer?.contactNumber || ""
        const routeName = o.Route?.routeName || routes.find(r => String(r.id) === String(o.routeId))?.routeName || ""
        const items = (o.items as any[]) || []
        const totalItemsCount = items.length
        const totalOrderQty = items.reduce((sum: number, it: any) => {
          const bQty = Number(it.qty ?? 0)
          const fQty = Number(it.freeIssueQty ?? calculateFreeIssueQty(it, bQty))
          return sum + bQty + fQty
        }, 0)
        const orderPaymentTypesLabel = o.paymentTypes && o.paymentTypes.length > 0
          ? o.paymentTypes.join(", ")
          : "Unpaid / No Payment"

        summaryRows.push([
          o.orderNumber,
          o.isTaxInvoice ? "Tax Invoice" : "Regular",
          o.customerName || "",
          customerAddress,
          contactNumber,
          routeName,
          o.customerType || "",
          o.isDelivery ? "Delivery" : "Pickup",
          o.orderDate ? o.orderDate.substring(0, 10) : "",
          o.deliveryDate ? o.deliveryDate.substring(0, 10) : "",
          o.dispatchDate ? o.dispatchDate.substring(0, 10) : "",
          o.SalesPerson?.fullName || "",
          o.poNumber || "",
          totalItemsCount,
          totalOrderQty,
          Number(o.subTotal ?? 0),
          Number(o.taxAmount ?? 0),
          Number(o.totalAmount ?? 0),
          orderPaymentTypesLabel,
          Number(o.paidAmount ?? 0),
          o.status || "",
          o.deliveryOrderStatus || "No DO",
        ])
      })
      const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows)
      wsSummary["!cols"] = [
        { wch: 16 }, { wch: 13 }, { wch: 30 }, { wch: 35 }, { wch: 18 }, { wch: 20 }, { wch: 14 }, { wch: 10 },
        { wch: 13 }, { wch: 13 }, { wch: 13 },
        { wch: 20 }, { wch: 14 },
        { wch: 12 }, { wch: 12 },
        { wch: 17 }, { wch: 17 }, { wch: 17 },
        { wch: 22 }, { wch: 17 },
        { wch: 12 }, { wch: 14 },
      ]
      XLSX.utils.book_append_sheet(wb, wsSummary, "Orders Summary")

      // ── Sheet 2: Item Details ────────────────────────────────────────────
      const itemHeader = [
        "Order #", "Customer", "Customer Address", "Contact Number", "Order Date", "SO Status", "DO Status",
        "Item Name", "Code", "Unit", "Qty", "Free Qty", "Total Qty", "Unit Price (LKR)",
        "Discount %", "Tax Item?",
        "Line Total (LKR)",
      ]
      const itemRows: any[][] = [itemHeader]
      orders.forEach((o) => {
        const customerObj = customers.find(c => String(c.id) === String(o.customerId))
        const customerAddress = o.deliveryAddress || customerObj?.address || o.Customer?.address || ""
        const contactNumber = o.contactNumber || customerObj?.contactNumber || o.Customer?.contactNumber || ""

        if (o.items && (o.items as any[]).length > 0) {
          (o.items as any[]).forEach((item: any) => {
            const itemName = item.item?.name || item.Item?.name || item.itemName || item.name || ""
            const itemCode = item.code || item.item?.barcode || item.Item?.sku || ""
            const itemUnit = item.item?.unit || item.Item?.unit || item.unit || ""
            const billedQty = Number(item.qty ?? 0)
            const freeQty = Number(item.freeIssueQty ?? calculateFreeIssueQty(item, billedQty))
            const totalQty = billedQty + freeQty

            itemRows.push([
              o.orderNumber,
              o.customerName || "",
              customerAddress,
              contactNumber,
              o.orderDate ? o.orderDate.substring(0, 10) : "",
              o.status || "",
              o.deliveryOrderStatus || "No DO",
              itemName,
              itemCode,
              itemUnit,
              billedQty,
              freeQty,
              totalQty,
              Number(item.price ?? 0),
              Number(item.discount ?? 0),
              item.isTaxItem ? "Yes" : "No",
              Number(item.total ?? (billedQty * (item.price ?? 0))),
            ])
          })
        } else {
          itemRows.push([
            o.orderNumber, o.customerName || "",
            customerAddress, contactNumber,
            o.orderDate ? o.orderDate.substring(0, 10) : "",
            o.status || "", o.deliveryOrderStatus || "No DO",
            "", "", "", "", "", "", "", "", "", "",
          ])
        }
      })
      const wsItems = XLSX.utils.aoa_to_sheet(itemRows)
      wsItems["!cols"] = [
        { wch: 16 }, { wch: 30 }, { wch: 35 }, { wch: 18 }, { wch: 13 }, { wch: 12 }, { wch: 14 },
        { wch: 30 }, { wch: 14 }, { wch: 10 }, { wch: 10 }, { wch: 10 }, { wch: 10 }, { wch: 16 },
        { wch: 11 }, { wch: 10 }, { wch: 16 },
      ]
      XLSX.utils.book_append_sheet(wb, wsItems, "Item Details")

      // ── Sheet 3: Item Total Qty Summary ──────────────────────────────────
      const itemSummaryMap = new Map<string, {
        itemCode: string
        itemName: string
        unit: string
        totalBilledQty: number
        totalFreeQty: number
        totalCombinedQty: number
        ordersCount: number
        orderNumbers: Set<string>
        totalAmount: number
      }>()

      orders.forEach((o) => {
        if (o.items && Array.isArray(o.items)) {
          o.items.forEach((item: any) => {
            const itemId = item.itemId ?? item.item?.id ?? item.Item?.id ?? item.code ?? item.name
            const key = String(itemId || item.itemName || item.item?.name || "Unknown")
            const itemName = item.item?.name || item.Item?.name || item.itemName || item.name || "Unknown Item"
            const itemCode = item.code || item.item?.barcode || item.Item?.sku || item.item?.code || "-"
            const unit = item.item?.unit || item.Item?.unit || item.unit || ""
            const billedQty = Number(item.qty ?? 0)
            const freeQty = Number(item.freeIssueQty ?? calculateFreeIssueQty(item, billedQty))
            const lineTotal = Number(item.total ?? (billedQty * Number(item.price ?? 0)))

            if (!itemSummaryMap.has(key)) {
              itemSummaryMap.set(key, {
                itemCode,
                itemName,
                unit,
                totalBilledQty: 0,
                totalFreeQty: 0,
                totalCombinedQty: 0,
                ordersCount: 0,
                orderNumbers: new Set<string>(),
                totalAmount: 0,
              })
            }

            const record = itemSummaryMap.get(key)!
            record.totalBilledQty += billedQty
            record.totalFreeQty += freeQty
            record.totalCombinedQty += (billedQty + freeQty)
            record.totalAmount += lineTotal
            if (o.orderNumber) {
              record.orderNumbers.add(o.orderNumber)
            }
          })
        }
      })

      const sheet3Header = [
        "Item Code",
        "Item Name",
        "Unit",
        "Total Billed Qty",
        "Total Free Qty",
        "Total Qty",
        "Orders Count",
        "Total Amount (LKR)",
      ]
      const sheet3Rows: any[][] = [sheet3Header]

      let grandBilledQty = 0
      let grandFreeQty = 0
      let grandTotalQty = 0
      let grandTotalAmount = 0

      // Sort items by name alphabetically
      const sortedItemSummary = Array.from(itemSummaryMap.values()).sort((a, b) =>
        a.itemName.localeCompare(b.itemName)
      )

      sortedItemSummary.forEach((rec) => {
        grandBilledQty += rec.totalBilledQty
        grandFreeQty += rec.totalFreeQty
        grandTotalQty += rec.totalCombinedQty
        grandTotalAmount += rec.totalAmount

        sheet3Rows.push([
          rec.itemCode,
          rec.itemName,
          rec.unit,
          rec.totalBilledQty,
          rec.totalFreeQty,
          rec.totalCombinedQty,
          rec.orderNumbers.size,
          Number(rec.totalAmount.toFixed(2)),
        ])
      })

      // Summary row at the bottom
      if (sortedItemSummary.length > 0) {
        sheet3Rows.push([
          "TOTAL",
          `${sortedItemSummary.length} Unique Items`,
          "",
          grandBilledQty,
          grandFreeQty,
          grandTotalQty,
          orders.length,
          Number(grandTotalAmount.toFixed(2)),
        ])
      }

      const wsItemSummary = XLSX.utils.aoa_to_sheet(sheet3Rows)
      wsItemSummary["!cols"] = [
        { wch: 16 }, // Item Code
        { wch: 35 }, // Item Name
        { wch: 10 }, // Unit
        { wch: 16 }, // Total Billed Qty
        { wch: 16 }, // Total Free Qty
        { wch: 14 }, // Total Qty
        { wch: 14 }, // Orders Count
        { wch: 18 }, // Total Amount (LKR)
      ]
      XLSX.utils.book_append_sheet(wb, wsItemSummary, "Item Total Qty Summary")

      // ── Sheet 4: Customer Order Summary ──────────────────────────────────
      const customerSummaryGroups = groupOrdersByCustomer(orders).sort(
        (a, b) => b.orderCount - a.orderCount || b.totalAmount - a.totalAmount || a.customerName.localeCompare(b.customerName)
      )
      const customerSheetHeader = [
        "Customer",
        "Customer Type",
        "Customer Address",
        "Contact Number",
        "Total Orders",
        "Pending",
        "Approved",
        "Delivered",
        "Cancelled / Rejected",
        "Total Amount (LKR)",
      ]
      const customerSheetRows: any[][] = [customerSheetHeader]
      let csOrdersTotal = 0
      let csPendingTotal = 0
      let csApprovedTotal = 0
      let csDeliveredTotal = 0
      let csCancelledTotal = 0
      let csAmountTotal = 0

      customerSummaryGroups.forEach((g) => {
        const cancelledRejected = g.cancelledCount + g.rejectedCount
        csOrdersTotal += g.orderCount
        csPendingTotal += g.pendingCount
        csApprovedTotal += g.approvedCount
        csDeliveredTotal += g.deliveredCount
        csCancelledTotal += cancelledRejected
        csAmountTotal += g.totalAmount

        const customerObj = customers.find(c => String(c.id) === String(g.customerId))
        const address = g.customerAddress || customerObj?.address || ""
        const contact = g.contactNumber || customerObj?.contactNumber || ""

        customerSheetRows.push([
          g.customerName,
          g.customerType,
          address,
          contact,
          g.orderCount,
          g.pendingCount,
          g.approvedCount,
          g.deliveredCount,
          cancelledRejected,
          Number(g.totalAmount.toFixed(2)),
        ])
      })

      if (customerSummaryGroups.length > 0) {
        customerSheetRows.push([
          "TOTAL",
          `${customerSummaryGroups.length} Customers`,
          "",
          "",
          csOrdersTotal,
          csPendingTotal,
          csApprovedTotal,
          csDeliveredTotal,
          csCancelledTotal,
          Number(csAmountTotal.toFixed(2)),
        ])
      }

      const wsCustomerSummary = XLSX.utils.aoa_to_sheet(customerSheetRows)
      wsCustomerSummary["!cols"] = [
        { wch: 32 },
        { wch: 16 },
        { wch: 35 },
        { wch: 18 },
        { wch: 14 },
        { wch: 12 },
        { wch: 12 },
        { wch: 12 },
        { wch: 20 },
        { wch: 18 },
      ]
      XLSX.utils.book_append_sheet(wb, wsCustomerSummary, "Customer Order Summary")

      // ── Sheet 5: Payment Type Wise Sales ─────────────────────────────────
      interface PaymentTypeSalesGroup {
        key: string
        paymentTypeName: string
        isUnpaid: boolean
        orderIds: Set<number>
        customerIds: Set<string>
        receiptNumbers: Set<string>
        orderTotalAmount: number
        paidAmount: number
        rows: Array<{
          paymentTypeName: string
          orderNumber: string
          invoiceNumbers: string
          orderDate: string
          customerName: string
          routeName: string
          salesPerson: string
          soStatus: string
          doStatus: string
          orderTotal: number
          paidViaType: number
          totalPaid: number
          balance: number
          receiptNumbers: string
        }>
      }

      const paymentTypeGroupMap = new Map<string, PaymentTypeSalesGroup>()
      const getOrCreatePaymentGroup = (key: string, paymentTypeName: string, isUnpaid: boolean) => {
        if (!paymentTypeGroupMap.has(key)) {
          paymentTypeGroupMap.set(key, {
            key,
            paymentTypeName,
            isUnpaid,
            orderIds: new Set<number>(),
            customerIds: new Set<string>(),
            receiptNumbers: new Set<string>(),
            orderTotalAmount: 0,
            paidAmount: 0,
            rows: [],
          })
        }
        return paymentTypeGroupMap.get(key)!
      }

      const selectedSpecificPaymentTypeId =
        searchPaymentTypeId !== "ALL" && searchPaymentTypeId !== "UNPAID"
          ? Number(searchPaymentTypeId)
          : null

      const allUniqueCustomerKeys = new Set<string>()
      const allUniqueReceiptNumbers = new Set<string>()
      let grandOrderSalesTotal = 0
      let grandCollectedTotal = 0

      orders.forEach((o) => {
        const orderTotal = Number(o.totalAmount ?? 0)
        const totalPaid = Number(o.paidAmount ?? 0)
        const balance = Number(o.balanceAmount ?? Math.max(0, orderTotal - totalPaid - Number(o.setoffAmount ?? 0)))
        const routeName = o.Route?.routeName || routes.find(r => String(r.id) === String(o.routeId))?.routeName || ""
        const salesPerson = o.SalesPerson?.fullName || ""
        const invoiceNumbersStr = (o.invoiceNumbers || []).join(", ")
        const customerKey = o.customerId ? `id_${o.customerId}` : `name_${(o.customerName || "").toLowerCase()}`
        const orderDateStr = o.orderDate ? o.orderDate.substring(0, 10) : ""

        allUniqueCustomerKeys.add(customerKey)
        grandOrderSalesTotal += orderTotal

        const rawBreakdown = o.paymentBreakdown || []
        const filteredBreakdown = selectedSpecificPaymentTypeId
          ? rawBreakdown.filter(b => Number(b.paymentTypeId) === selectedSpecificPaymentTypeId)
          : rawBreakdown

        if (filteredBreakdown.length > 0) {
          filteredBreakdown.forEach((b) => {
            const key = `pt_${b.paymentTypeId}`
            const ptName = b.paymentTypeName || `Payment Type #${b.paymentTypeId}`
            const group = getOrCreatePaymentGroup(key, ptName, false)
            const paidViaType = Number(b.amount ?? 0)

            group.orderIds.add(o.id)
            group.customerIds.add(customerKey)
            group.orderTotalAmount += orderTotal
            group.paidAmount += paidViaType
            grandCollectedTotal += paidViaType

            const recs = b.receiptNumbers || []
            recs.forEach((rn) => {
              group.receiptNumbers.add(rn)
              allUniqueReceiptNumbers.add(rn)
            })

            group.rows.push({
              paymentTypeName: ptName,
              orderNumber: o.orderNumber,
              invoiceNumbers: invoiceNumbersStr,
              orderDate: orderDateStr,
              customerName: o.customerName || "",
              routeName,
              salesPerson,
              soStatus: o.status || "",
              doStatus: o.deliveryOrderStatus || "No DO",
              orderTotal,
              paidViaType,
              totalPaid,
              balance,
              receiptNumbers: recs.join(", "),
            })
          })
        } else {
          const group = getOrCreatePaymentGroup("UNPAID", "Unpaid / No Payment", true)
          group.orderIds.add(o.id)
          group.customerIds.add(customerKey)
          group.orderTotalAmount += orderTotal

          group.rows.push({
            paymentTypeName: "Unpaid / No Payment",
            orderNumber: o.orderNumber,
            invoiceNumbers: invoiceNumbersStr,
            orderDate: orderDateStr,
            customerName: o.customerName || "",
            routeName,
            salesPerson,
            soStatus: o.status || "",
            doStatus: o.deliveryOrderStatus || "No DO",
            orderTotal,
            paidViaType: 0,
            totalPaid,
            balance,
            receiptNumbers: "",
          })
        }
      })

      const sortedPaymentGroups = Array.from(paymentTypeGroupMap.values()).sort((a, b) => {
        if (a.isUnpaid !== b.isUnpaid) return a.isUnpaid ? 1 : -1
        return b.paidAmount - a.paidAmount || b.orderTotalAmount - a.orderTotalAmount || a.paymentTypeName.localeCompare(b.paymentTypeName)
      })

      const paymentTypeSheetRows: any[][] = []

      // Section 1: Payment Type Summary
      paymentTypeSheetRows.push(["PAYMENT TYPE WISE SALES SUMMARY"])
      paymentTypeSheetRows.push([
        "Payment Type",
        "Orders Count",
        "Customers Count",
        "Receipts Count",
        "Order Total Value (LKR)",
        "Paid / Collected (LKR)",
        "Share of Collected (%)",
      ])

      sortedPaymentGroups.forEach((g) => {
        const sharePct = !g.isUnpaid && grandCollectedTotal > 0
          ? `${((g.paidAmount / grandCollectedTotal) * 100).toFixed(1)}%`
          : "-"
        paymentTypeSheetRows.push([
          g.paymentTypeName,
          g.orderIds.size,
          g.customerIds.size,
          g.receiptNumbers.size,
          Number(g.orderTotalAmount.toFixed(2)),
          Number(g.paidAmount.toFixed(2)),
          sharePct,
        ])
      })

      if (sortedPaymentGroups.length > 0) {
        paymentTypeSheetRows.push([
          "TOTAL (Unique Orders)",
          orders.length,
          allUniqueCustomerKeys.size,
          allUniqueReceiptNumbers.size,
          Number(grandOrderSalesTotal.toFixed(2)),
          Number(grandCollectedTotal.toFixed(2)),
          grandCollectedTotal > 0 ? "100.0%" : "0.0%",
        ])
      }

      // Blank separator row + Section 2: Detailed Orders by Payment Type
      paymentTypeSheetRows.push([])
      paymentTypeSheetRows.push(["PAYMENT TYPE WISE SALES DETAILS"])
      paymentTypeSheetRows.push([
        "Payment Type",
        "Order #",
        "Invoice #(s)",
        "Order Date",
        "Customer",
        "Route",
        "Sales Person",
        "SO Status",
        "DO Status",
        "Order Total (LKR)",
        "Paid via Type (LKR)",
        "Total Paid (LKR)",
        "Balance (LKR)",
        "Receipt #(s)",
      ])

      sortedPaymentGroups.forEach((g) => {
        g.rows.forEach((r) => {
          paymentTypeSheetRows.push([
            r.paymentTypeName,
            r.orderNumber,
            r.invoiceNumbers,
            r.orderDate,
            r.customerName,
            r.routeName,
            r.salesPerson,
            r.soStatus,
            r.doStatus,
            Number(r.orderTotal.toFixed(2)),
            Number(r.paidViaType.toFixed(2)),
            Number(r.totalPaid.toFixed(2)),
            Number(r.balance.toFixed(2)),
            r.receiptNumbers,
          ])
        })
      })

      const wsPaymentTypeSales = XLSX.utils.aoa_to_sheet(paymentTypeSheetRows)
      wsPaymentTypeSales["!cols"] = [
        { wch: 24 }, // Payment Type
        { wch: 16 }, // Order # / Orders Count
        { wch: 20 }, // Invoice #(s) / Customers Count
        { wch: 14 }, // Order Date / Receipts Count
        { wch: 30 }, // Customer / Order Total Value
        { wch: 20 }, // Route / Paid / Collected
        { wch: 20 }, // Sales Person / Share %
        { wch: 13 }, // SO Status
        { wch: 14 }, // DO Status
        { wch: 18 }, // Order Total (LKR)
        { wch: 18 }, // Paid via Type (LKR)
        { wch: 18 }, // Total Paid (LKR)
        { wch: 16 }, // Balance (LKR)
        { wch: 22 }, // Receipt #(s)
      ]
      XLSX.utils.book_append_sheet(wb, wsPaymentTypeSales, "Payment Type Wise Sales")

      const selectedPaymentTypeName = searchPaymentTypeId === "UNPAID"
        ? "Unpaid"
        : searchPaymentTypeId !== "ALL"
          ? (paymentTypes.find(pt => String(pt.id) === searchPaymentTypeId)?.paymentTypeName || `PT_${searchPaymentTypeId}`).replace(/[^a-zA-Z0-9_-]/g, "")
          : null

      const activeFilters = [
        searchStatus !== "ALL" ? searchStatus : null,
        searchDeliveryOrderStatus !== "ALL" ? searchDeliveryOrderStatus : null,
        searchIsTaxInvoice !== "ALL" ? searchIsTaxInvoice : null,
        selectedPaymentTypeName,
      ].filter(Boolean).join("_")

      XLSX.writeFile(wb, `SalesOrders_${activeFilters ? activeFilters + "_" : ""}${dateStr}.xlsx`)
    } catch (err: any) {
      console.error("Export failed:", err)
      toastr.error("Export failed: " + (err.message || "Unknown error"))
    } finally {
      setExporting(false)
    }
  }

  return (
    <ERPLayout>
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-3xl font-bold">Sales Orders</h1>
            <p className="text-muted-foreground">Manage customer orders and deliveries</p>
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              onClick={exportSalesOrdersExcel}
              disabled={exporting}
              className="border-green-600 text-green-700 hover:bg-green-50"
            >
              {exporting ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <FileDown className="h-4 w-4 mr-2" />}
              {exporting ? "Exporting..." : "Export Excel"}
            </Button>

            <Dialog open={openDialog} onOpenChange={setOpenDialog}>
              <DialogTrigger asChild>
                <Button onClick={() => {
                  setNewOrder({
                    customerId: "",
                    routeId: "",
                    idSalesPerson: "",
                    isDelivery: false,
                    orderDate: getToday(),
                    deliveryDate: "",
                    deliveryAddress: "",
                    poNumber: "",
                    dispatchDate: "",
                    timeSlot: "",
                    items: [],
                    isTaxInvoice: false,
                  })
                  setOpenDialog(true)
                }}>
                  <Plus className="h-4 w-4 mr-2" />
                  Create New Order
                </Button>
              </DialogTrigger>
              <DialogContent className="max-w-7xl max-h-[90vh] overflow-y-auto">
                <DialogHeader>
                  <DialogTitle>Create New Sales Order</DialogTitle>
                </DialogHeader>
                <div className="space-y-4">
                  <div className="grid grid-cols-5 gap-4">
                    <div>
                      <Label htmlFor="orderDate">Order Date <span className="text-red-600">*</span></Label>
                      <Input
                        disabled
                        id="orderDate"
                        type="date"
                        value={newOrder.orderDate}
                        onChange={(e) => setNewOrder({ ...newOrder, orderDate: e.target.value })}
                      />
                    </div>
                    <div className="col-span-2">
                      <Label htmlFor="customer">Customer <span className="text-red-600">*</span></Label>
                      <CustomerSelect
                        customers={customers}
                        value={newOrder.customerId}
                        onValueChange={(id) => {
                          const value = id ? String(id) : ""
                          setNewOrder((prev) => {
                            const selectedCust = customers.find((cust) => String(cust.id) === value)
                            const defaultDeliveryDate = selectedCust?.type !== "Supermarket" ? getToday() : ""

                            return {
                              ...prev,
                              customerId: value,
                              routeId: (selectedCust as any)?.routes?.[0]?.id ? String((selectedCust as any).routes[0].id) : "",
                              deliveryAddress: selectedCust?.address || "",
                              isTaxInvoice: selectedCust?.isTaxInclusive || false,
                              deliveryDate: defaultDeliveryDate,
                              dispatchDate: "",
                              timeSlot: ""
                            }
                          })
                        }}
                        placeholder="Select customer..."
                        showMainBadge={true}
                        className="w-full font-normal"
                      />
                      {isCheckingLimit && (
                        <div className="text-[10px] text-muted-foreground mt-1 flex items-center gap-1">
                          <HourglassIcon className="h-3 w-3 animate-spin" />
                          <span>Checking credit limit & discounts...</span>
                        </div>
                      )}
                      {customerOutstanding?.creditExceeded && (
                        <div className="bg-red-50 border border-red-200 text-red-800 p-3 rounded-md flex items-start gap-3 mt-2 animate-in fade-in slide-in-from-top-1">
                          <AlertTriangle className="h-5 w-5 text-red-600 shrink-0 mt-0.5" />
                          <div className="flex-1">
                            <p className="font-semibold text-xs">Credit Limit Exceeded!</p>
                            <p className="text-[10px] leading-tight mt-0.5">
                              Customer has exceeded their assigned credit limit.
                            </p>
                            <div className="grid grid-cols-2 gap-x-4 gap-y-1 mt-2 text-[10px]">
                              <span>Outstanding:</span>
                              <span className="font-mono font-bold text-red-700">LKR {parseFloat(customerOutstanding.totalOutstanding).toLocaleString('en-US', { minimumFractionDigits: 2 })}</span>
                              <span>Credit Limit:</span>
                              <span className="font-mono">LKR {parseFloat(customerOutstanding.creditLimit).toLocaleString('en-US', { minimumFractionDigits: 2 })}</span>
                            </div>
                          </div>
                        </div>
                      )}
                      {!isCheckingLimit && newOrder.customerId && !customerOutstanding?.creditExceeded && customerOutstanding?.creditLimit > 0 && (
                        <div className="bg-green-50 border border-green-100 text-green-800 p-2 rounded-md mt-2 flex items-center gap-2 text-[10px]">
                          <CheckCircle2 className="h-3.5 w-3.5 text-green-600" />
                          <span>Credit OK. Available Limit: LKR {(parseFloat(customerOutstanding.creditLimit) - parseFloat(customerOutstanding.totalOutstanding)).toLocaleString('en-US', { minimumFractionDigits: 2 })}</span>
                        </div>
                      )}
                      {newOrder.customerId && availableItems.length === 0 && (
                        <p className="text-xs text-orange-600 mt-1 flex items-center gap-1">
                          <span>⚠️</span>
                          <span>No items available for this customer.</span>
                        </p>
                      )}
                    </div>
                    <div>
                      <Label htmlFor="isDelivery">Order Type</Label>
                      <div className="flex items-center space-x-3 mt-2">
                        <span className={`text-sm ${!newOrder.isDelivery ? 'text-blue-600 font-medium' : 'text-muted-foreground'}`}>
                          Pickup
                        </span>
                        <Switch
                          id="isDelivery"
                          checked={newOrder.isDelivery}
                          onCheckedChange={(checked) => {
                            // If switching to pickup (checked = false), set delivery date to today
                            const updatedOrder = {
                              ...newOrder,
                              isDelivery: checked,
                              // Auto-set today's date when switching to pickup
                              deliveryDate: !checked ? getToday() : newOrder.deliveryDate,
                              dispatchDate: "",
                              timeSlot: ""
                            }
                            setNewOrder(updatedOrder)
                          }}
                        />
                        <span className={`text-sm ${newOrder.isDelivery ? 'text-green-600 font-medium' : 'text-muted-foreground'}`}>
                          Delivery
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground mt-1">
                        {newOrder.isDelivery ? "Order will be delivered to customer" : "Customer will pickup the order"}
                      </p>
                    </div>
                    <div>
                      <Label htmlFor="isTaxInvoice">Tax Invoice</Label>
                      <div className="flex items-center space-x-3 mt-2">
                        <span className={`text-sm ${!newOrder.isTaxInvoice ? 'text-blue-600 font-medium' : 'text-muted-foreground'}`}>
                          Regular
                        </span>
                        <Switch
                          id="isTaxInvoice"
                          checked={newOrder.isTaxInvoice && (selectedCustomer?.isTaxInclusive || false)}
                          disabled={!selectedCustomer?.isTaxInclusive}
                          onCheckedChange={(checked) => {
                            setNewOrder({ ...newOrder, isTaxInvoice: checked && (selectedCustomer?.isTaxInclusive || false) })
                          }}
                        />
                        <span className={`text-sm ${newOrder.isTaxInvoice && selectedCustomer?.isTaxInclusive ? 'text-green-600 font-medium' : 'text-muted-foreground'}`}>
                          Tax Invoice
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground mt-1">
                        {selectedCustomer?.isTaxInclusive
                          ? newOrder.isTaxInvoice
                            ? `Tax Number: ${selectedCustomer.taxNumber}`
                            : "Regular invoice"
                          : "Customer does not support tax invoices"}
                      </p>
                    </div>

                  </div>

                  <div className="grid-cols-5 grid gap-4">
                    <div>
                      <Label htmlFor="deliveryDate">{newOrder.isDelivery ? "Delivery Date" : "Pickup Date"}<span className="text-red-600">*</span></Label>
                      <Input
                        id="deliveryDate"
                        type="date"
                        value={newOrder.deliveryDate}
                        onChange={(e) => setNewOrder({ ...newOrder, deliveryDate: e.target.value })}
                        min={getToday()}
                        disabled={!newOrder.customerId}
                        placeholder="Select customer first"
                      />
                    </div>
                    <div className="col-span-2">
                      <Label htmlFor="deliveryAddress">
                        {newOrder.isDelivery ? "Delivery Address" : "Address"}
                        <span className="text-red-600">*</span>
                      </Label>
                      <Input
                        id="deliveryAddress"
                        placeholder={newOrder.isDelivery ? "Enter delivery address" : "Enter address"}
                        value={newOrder.deliveryAddress}
                        onChange={(e) => setNewOrder({ ...newOrder, deliveryAddress: e.target.value })}
                      />
                    </div>

                    {newOrder.isDelivery && (
                      <div>
                        <Label htmlFor="dispatchDate">Dispatch Date<span className="text-red-600">*</span></Label>
                        <Input
                          id="dispatchDate"
                          type="date"
                          value={newOrder.dispatchDate}
                          onChange={(e) => setNewOrder({ ...newOrder, dispatchDate: e.target.value })}
                          min={getToday()}
                          disabled={!newOrder.customerId}
                          placeholder="Select customer first"
                        />
                      </div>
                    )}
                    <div>
                      <Label htmlFor="salesPerson">Sales Person</Label>
                      <Select
                        value={newOrder.idSalesPerson}
                        onValueChange={(value) => {
                          setNewOrder({ ...newOrder, idSalesPerson: value })
                        }}
                      >
                        <SelectTrigger id="salesPerson">
                          <SelectValue placeholder="Select sales person" />
                        </SelectTrigger>
                        <SelectContent>
                          {salesPersons.map((sp) => (
                            <SelectItem key={sp.id} value={String(sp.id)}>
                              {sp.fullName}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div>
                      <Label htmlFor="poNumber">
                        PO Number
                      </Label>
                      <Input
                        id="poNumber"
                        placeholder="Enter PO Number"
                        value={newOrder.poNumber}
                        onChange={(e) => setNewOrder({ ...newOrder, poNumber: e.target.value })}
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <Label>Order Items <span className="text-red-600">*</span></Label>
                      {newOrder.customerId && (
                        <div className="text-sm text-muted-foreground">
                          <span className={`px-2 py-1 rounded-full text-xs font-medium ${availableItems.length > 0
                            ? 'bg-green-100 text-green-700'
                            : 'bg-orange-100 text-orange-700'
                            }`}>
                            {availableItems.length} item{availableItems.length !== 1 ? 's' : ''} available
                          </span>
                        </div>
                      )}
                    </div>
                    <Table className="min-w-[700px] max-w-full text-xs">
                      <TableHeader>
                        <TableRow className="h-8 bg-gray-100">
                          <TableHead className="py-1 min-w-[350px]">Item Name</TableHead>
                          <TableHead className="py-1">Code</TableHead>
                          <TableHead className="py-1">Quantity</TableHead>
                          <TableHead className="py-1">Free Qty</TableHead>
                          <TableHead className="py-1">Price</TableHead>
                          <TableHead className="py-1">Discount (%)</TableHead>
                          <TableHead className="py-1">Discounted Price</TableHead>
                          {(selectedCustomer?.isTaxInclusive || false) && <TableHead className="py-1">Excluding Tax Price</TableHead>}
                          <TableHead className="py-1">Total</TableHead>
                          <TableHead className="py-1">Action</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {newOrder.items.length === 0 ? (
                          <TableRow>
                            <TableCell colSpan={newOrder.isTaxInvoice && (selectedCustomer?.isTaxInclusive || false) ? 7 : 6} className="text-center py-8 text-muted-foreground">
                              No items added. Click "Add Item" to get started.
                            </TableCell>
                          </TableRow>
                        ) : (
                          newOrder.items.map((item, index) => {
                            const selectedItem = availableItems.find(ai => ai.item.id === item.itemId)
                            const sellingPrice = selectedItem?.item?.sellingPrice || 0
                            const unit = selectedItem?.item?.unit
                            const isTaxItem = item.isTaxItem || selectedItem?.item?.isTaxInclusive || false
                            const taxRateValue = currentLocation ? parseFloat(currentLocation.taxRate) / 100 : 0.18

                            // Use helper function to calculate item totals
                            const itemTotals = calculateItemTotals(
                              item.qty,
                              sellingPrice,
                              item.discount || 0,
                              isTaxItem,
                              newOrder.isTaxInvoice,
                              taxRateValue
                            )

                            return (
                              <TableRow key={index} className="h-10">
                                <TableCell className="py-1">
                                  <Popover open={itemPopoverOpen === index} onOpenChange={(open) => setItemPopoverOpen(open ? index : null)}>
                                    <PopoverTrigger asChild>
                                      <Button
                                        variant="outline"
                                        role="combobox"
                                        className="w-full justify-between h-8 font-normal"
                                      >
                                        {item.itemId
                                          ? availableItems.find((ai) => ai.item.id === item.itemId)?.item.name
                                          : "Select item..."}
                                        <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                                      </Button>
                                    </PopoverTrigger>
                                    <PopoverContent className="w-[350px] p-0" align="start">
                                      <Command>
                                        <CommandInput placeholder="Search item..." />
                                        <CommandList>
                                          <CommandEmpty>No item found.</CommandEmpty>
                                          <CommandGroup>
                                            {availableItems.map((availableItem) => (
                                              <CommandItem
                                                key={availableItem.item.id}
                                                value={availableItem.item.name + " " + (availableItem.item.sku || "")}
                                                onSelect={() => {
                                                  const value = availableItem.item.id
                                                  const selected = availableItems.find(ai => ai.item.id === value)
                                                  const updatedItems = [...newOrder.items]
                                                  updatedItems[index] = {
                                                    ...updatedItems[index],
                                                    itemId: value,
                                                    price: selected?.item?.sellingPrice || 0,
                                                    discount: (() => {
                                                      const categoryId = selected?.item?.categoryId || selected?.item?.Category?.id
                                                      const categoryDiscount = selectedCustomer?.CategoryDiscounts?.find(
                                                        (cd: any) => cd.categoryId === categoryId
                                                      )
                                                      return categoryDiscount ? categoryDiscount.discountPercentage : (selectedCustomer?.discountRate || 0)
                                                    })(),
                                                    isTaxItem: selected?.item?.isTaxInclusive || false,
                                                    discountedAmount: 0,
                                                    excludingTaxAmount: 0,
                                                    total: 0,
                                                  }
                                                  setNewOrder({ ...newOrder, items: updatedItems })
                                                  setItemPopoverOpen(null)
                                                }}
                                              >
                                                <Check
                                                  className={cn(
                                                    "mr-2 h-4 w-4",
                                                    item.itemId === availableItem.item.id ? "opacity-100" : "opacity-0"
                                                  )}
                                                />
                                                <div className="flex flex-col">
                                                  <div className="font-medium">{availableItem.item.name}</div>
                                                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                                                    <span>Stock: {availableItem.availability.totalAvailableQuantity}</span>
                                                    {availableItem.item.sku && (
                                                      <>
                                                        <span>•</span>
                                                        <span>{availableItem.item.sku}</span>
                                                      </>
                                                    )}
                                                  </div>
                                                </div>
                                              </CommandItem>
                                            ))}
                                          </CommandGroup>
                                        </CommandList>
                                      </Command>
                                    </PopoverContent>
                                  </Popover>
                                </TableCell>
                                <TableCell className="py-1">
                                  <span className="bg-blue-100 text-blue-700 px-1.5 py-0.5 rounded font-mono">
                                    {selectedItem?.customerItemCode?.code}
                                  </span>
                                </TableCell>
                                <TableCell className="py-1">
                                  <div className="space-y-0.5">
                                    <div className="flex items-center gap-1">
                                      <Input
                                        type="number"
                                        min={1}
                                        placeholder="Qty"
                                        value={item.qty}
                                        onChange={(e) => {
                                          const newQty = Number(e.target.value)

                                          if (newQty >= 1) {
                                            const updatedItems = [...newOrder.items]
                                            updatedItems[index].qty = newQty
                                            setNewOrder({ ...newOrder, items: updatedItems })
                                          }
                                        }}
                                        className={`h-8 w-24 ${selectedItem && item.qty > (selectedItem?.availability?.totalAvailableQuantity || 0) ? 'border-amber-500 focus:border-amber-500' : ''}`}
                                      />
                                      {unit && <span className="text-xs text-muted-foreground font-medium">{unit}</span>}
                                    </div>
                                    {selectedItem && item.qty > (selectedItem?.availability?.totalAvailableQuantity || 0) && (
                                      <p className="text-xs text-amber-600 font-medium">
                                        Insufficient stock (Available: {selectedItem.availability?.totalAvailableQuantity || 0})
                                      </p>
                                    )}
                                  </div>
                                </TableCell>
                                <TableCell className="py-1">
                                  {(() => {
                                    const freeQty = calculateFreeIssueQty(selectedItem, item.qty)
                                    return freeQty > 0 ? (
                                      <Badge variant="outline" className="bg-purple-50 text-purple-700 border-purple-300 font-semibold text-xs">
                                        +{freeQty} Free
                                      </Badge>
                                    ) : (
                                      <span className="text-xs text-muted-foreground">0</span>
                                    )
                                  })()}
                                </TableCell>
                                <TableCell className="py-1">
                                  <span className="text-xs font-medium">LKR {sellingPrice.toLocaleString()}</span>
                                </TableCell>
                                <TableCell className="py-1">
                                  <Input
                                    type="number"
                                    min={0}
                                    max={100}
                                    placeholder="0"
                                    value={item.discount || 0}
                                    onChange={(e) => {
                                      const value = Number(e.target.value)
                                      // Validate between 0 and 100
                                      if (value >= 0 && value <= 100) {
                                        const updatedItems = [...newOrder.items]
                                        updatedItems[index].discount = value
                                        setNewOrder({ ...newOrder, items: updatedItems })
                                      }
                                    }}
                                    className="w-24 h-8"
                                  />
                                </TableCell>

                                <TableCell className="py-1">
                                  <div className="text-xs">
                                    {isTaxItem ? (
                                      <span className="font-medium text-green-700">LKR {itemTotals.afterDiscount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                    ) : (
                                      <span className="text-muted-foreground">-</span>
                                    )}
                                  </div>
                                </TableCell>

                                {newOrder.isTaxInvoice && (selectedCustomer?.isTaxInclusive || false) && (
                                  <TableCell className="py-1">
                                    <div className="text-xs">
                                      {isTaxItem ? (
                                        <span className="font-medium text-blue-700">LKR {itemTotals.excludingTaxAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                      ) : (
                                        <span className="text-muted-foreground">-</span>
                                      )}
                                    </div>
                                  </TableCell>
                                )}
                                <TableCell className="py-1">
                                  <div className="text-xs">
                                    {item.discount && item.discount > 0 ? (
                                      <div>
                                        <p className="font-medium text-green-700">LKR {itemTotals.total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
                                      </div>
                                    ) : (
                                      <p className="font-medium text-green-700">LKR {itemTotals.total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
                                    )}
                                  </div>
                                </TableCell>
                                <TableCell className="py-1">
                                  <Button
                                    variant="outline"
                                    size="icon"
                                    onClick={() => {
                                      const updatedItems = newOrder.items.filter((_, i) => i !== index)
                                      setNewOrder({ ...newOrder, items: updatedItems })
                                    }}
                                    className="h-7 w-7"
                                  >
                                    <Trash2 className="h-3 w-3" />
                                  </Button>
                                </TableCell>
                              </TableRow>
                            )
                          })
                        )}
                      </TableBody>
                    </Table>
                    <div className="mt-3 space-y-1">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          const updatedItems = [...newOrder.items, {
                            itemId: 0,
                            qty: 1,
                            price: 0,
                            discount: 0,
                            Item: null,
                            item: null,
                            itemPriceId: 0,
                            code: "",
                            isTaxItem: false,
                            discountedAmount: 0,
                            excludingTaxAmount: 0,
                            total: 0,
                          } as SalesOrderItem]
                          setNewOrder({ ...newOrder, items: updatedItems })
                          setError("")
                        }}
                        disabled={availableItems.length === 0}
                      >
                        <Plus className="h-3 w-3 mr-1" />
                        Add Item
                      </Button>
                      {availableItems.length === 0 && (
                        <p className="text-xs text-muted-foreground">
                          Select a customer to add items
                        </p>
                      )}
                      {(() => {
                        const insufficientItems = newOrder.items
                          .map((item) => {
                            const selectedItem = availableItems.find(ai => ai.item.id === item.itemId)
                            const availableQty = selectedItem?.availability?.totalAvailableQuantity || 0
                            if (selectedItem && item.qty > availableQty) {
                              return {
                                name: selectedItem.item.name,
                                code: selectedItem.customerItemCode?.code || selectedItem.item.sku || '',
                                requested: item.qty,
                                available: availableQty,
                                unit: selectedItem.item.unit || ''
                              }
                            }
                            return null
                          })
                          .filter(Boolean) as { name: string; code: string; requested: number; available: number; unit: string }[]

                        if (insufficientItems.length === 0) return null

                        return (
                          <div className="bg-amber-50 border border-amber-200 text-amber-900 p-3 rounded-md flex items-start gap-3 mt-2">
                            <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                            <div className="flex-1 text-xs">
                              <p className="font-semibold text-amber-800">Insufficient Stock Warning</p>
                              <p className="text-[11px] text-amber-700 mt-0.5">
                                The following items exceed available stock, but you can still create the sales order:
                              </p>
                              <ul className="list-disc list-inside mt-1 space-y-0.5 text-[11px]">
                                {insufficientItems.map((it, idx) => (
                                  <li key={idx}>
                                    <span className="font-medium">{it.name}</span>
                                    {it.code ? ` (${it.code})` : ''}: Requested <span className="font-semibold">{it.requested} {it.unit}</span>, Available <span className="font-semibold">{it.available} {it.unit}</span>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          </div>
                        )
                      })()}
                    </div>
                  </div>

                  <div className="flex justify-between items-end pt-4 border-t">
                    <div className="space-y-1">
                      <div className="text-sm text-muted-foreground">
                        Total Items: {newOrder.items.length}
                      </div>
                      {(() => {
                        let totalExcludingTax = 0;
                        let totalDiscount = 0;
                        let totalTax = 0;
                        const taxRateValue = currentLocation ? parseFloat(currentLocation.taxRate) / 100 : 0.18;

                        for (const item of newOrder.items) {
                          const selectedItem = availableItems.find(ai => ai.item.id === item.itemId)
                          const sellingPrice = selectedItem?.item?.sellingPrice || 0
                          const isTaxItem = item.isTaxItem || selectedItem?.item?.isTaxInclusive || false

                          // Use helper function to calculate totals
                          const itemTotals = calculateItemTotals(
                            item.qty,
                            sellingPrice,
                            item.discount || 0,
                            isTaxItem,
                            newOrder.isTaxInvoice,
                            taxRateValue
                          )

                          totalExcludingTax += itemTotals.total
                          totalDiscount += itemTotals.discountedAmount

                          // Calculate tax for this item (use total which already includes qty)
                          if (isTaxItem) {
                            totalTax += itemTotals.total * taxRateValue
                          }
                        }

                        const finalTotal = totalExcludingTax + totalTax;

                        return (
                          <div className="space-y-1">
                            <div className="text-sm font-medium">
                              Subtotal (Excluding Tax): LKR {totalExcludingTax.toLocaleString('en-US', {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2
                              })}
                            </div>
                            {totalTax > 0 && (
                              <div className="text-sm font-medium text-blue-600">
                                Tax ({currentLocation?.taxRate}%): +LKR {totalTax.toLocaleString('en-US', {
                                  minimumFractionDigits: 2,
                                  maximumFractionDigits: 2
                                })}
                              </div>
                            )}
                            <div className="text-lg font-bold border-t pt-1">
                              Total Amount: LKR {finalTotal.toLocaleString('en-US', {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2
                              })}
                            </div>
                          </div>
                        )
                      })()}
                    </div>
                    <Button
                      onClick={handleCreateOrder}
                      disabled={loading || customerOutstanding?.creditExceeded}
                      className={customerOutstanding?.creditExceeded ? "bg-red-600 hover:bg-red-700" : ""}
                    >
                      {loading ? "Creating Order..." : customerOutstanding?.creditExceeded ? "Credit Limit Exceeded" : "Create Order"}
                    </Button>
                  </div>
                  {error && <div className="text-red-600">{error}</div>}
                </div>
              </DialogContent>
            </Dialog>
          </div>
        </div>

        {/* Summary Cards */}
        <div className="grid gap-4 md:grid-cols-4">
          <Card className="h-24 flex flex-col justify-center">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Total Orders</CardTitle>
              <ShoppingCart className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">{totalOrders}</div>
              <p className="text-xs text-muted-foreground">
                LKR {summaryData.totalAmount.toLocaleString('en-US', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2
                })}
              </p>
            </CardContent>
          </Card>

          {/* <Card className="h-24 flex flex-col justify-center">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Total Sales</CardTitle>
              <TrendingUp className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">
                LKR {summaryData.totalAmount.toLocaleString('en-US', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2
                })}
              </div>
              <p className="text-xs text-muted-foreground">Overall</p>
            </CardContent>
          </Card> */}

          <Card className="h-24 flex flex-col justify-center">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Approved Orders</CardTitle>
              <CheckCircle className="h-4 w-4 text-green-500" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">
                {summaryData.totalApprovedCount}
              </div>
              <p className="text-xs text-muted-foreground">
                LKR {summaryData.totalApprovedAmount.toLocaleString('en-US', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2
                })}
              </p>
            </CardContent>
          </Card>

          <Card className="h-24 flex flex-col justify-center">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Pending Orders</CardTitle>
              <Clock className="h-4 w-4 text-orange-500" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">
                {summaryData.totalPendingCount}
              </div>
              <p className="text-xs text-muted-foreground">
                LKR {summaryData.totalPendingAmount.toLocaleString('en-US', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2
                })}
              </p>
            </CardContent>
          </Card>

          <Card className="h-24 flex flex-col justify-center">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Delivered Orders</CardTitle>
              <CheckCircle className="h-4 w-4 text-blue-500" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">
                {summaryData.totalDeliveredCount}
              </div>
              <p className="text-xs text-muted-foreground">
                LKR {summaryData.totalDeliveredAmount.toLocaleString('en-US', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2
                })}
              </p>
            </CardContent>
          </Card>
        </div>

        {/* Orders List */}
        <Card>
          <CardHeader className="p-2 bg-slate-50/50 border-b border-slate-100 space-y-2">
            {/* View Switcher & Customer-Wise Controls */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center rounded-lg bg-slate-200/70 p-0.5 border border-slate-200">
                <button
                  type="button"
                  onClick={() => setViewMode("list")}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-all",
                    viewMode === "list"
                      ? "bg-white text-slate-900 shadow-sm"
                      : "text-slate-600 hover:text-slate-900"
                  )}
                >
                  <List className="h-3.5 w-3.5" />
                  All Orders
                  <Badge variant="secondary" className="ml-0.5 px-1.5 py-0 text-[10px] h-4">
                    {totalOrders}
                  </Badge>
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("customer")}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-all",
                    viewMode === "customer"
                      ? "bg-white text-slate-900 shadow-sm"
                      : "text-slate-600 hover:text-slate-900"
                  )}
                >
                  <Users className="h-3.5 w-3.5" />
                  Customer-Wise
                  {viewMode === "customer" && !customerWiseLoading && (
                    <Badge variant="secondary" className="ml-0.5 px-1.5 py-0 text-[10px] h-4 bg-blue-100 text-blue-700">
                      {customerGroups.length}
                    </Badge>
                  )}
                </button>
              </div>

              {viewMode === "customer" && (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {!customerWiseLoading && (
                    <span className="text-muted-foreground">
                      {customerGroups.length} {customerGroups.length === 1 ? "customer" : "customers"} • {customerWiseOrders.length} {customerWiseOrders.length === 1 ? "order" : "orders"}
                    </span>
                  )}
                  <Select
                    value={customerSortBy}
                    onValueChange={(value: "orders_desc" | "orders_asc" | "amount_desc" | "name_asc" | "latest") =>
                      setCustomerSortBy(value)
                    }
                  >
                    <SelectTrigger className="h-8 text-xs w-[165px]">
                      <SelectValue placeholder="Sort customers" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem className="text-xs" value="orders_desc">Sort: Most Orders</SelectItem>
                      <SelectItem className="text-xs" value="orders_asc">Sort: Fewest Orders</SelectItem>
                      <SelectItem className="text-xs" value="amount_desc">Sort: Highest Amount</SelectItem>
                      <SelectItem className="text-xs" value="name_asc">Sort: Customer (A-Z)</SelectItem>
                      <SelectItem className="text-xs" value="latest">Sort: Latest Order</SelectItem>
                    </SelectContent>
                  </Select>
                  {customerGroups.length > 0 && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={toggleExpandAllCustomers}
                      className="h-8 text-xs"
                    >
                      {allCustomersExpanded ? "Collapse All" : "Expand All"}
                    </Button>
                  )}
                </div>
              )}
            </div>

            {/* Search and Filters */}
            <div className="flex flex-wrap items-center gap-2 w-full text-xs">
              <div className="relative">
                <Search className="absolute left-2.5 top-1/2 transform -translate-y-1/2 text-gray-400 h-3.5 w-3.5" />
                <Input
                  placeholder="Search orders..."
                  value={searchTerm}
                  onChange={(e) => {
                    setSearchTerm(e.target.value)
                    setCurrentPage(1)
                  }}
                  className="pl-8 h-8 text-xs w-48 sm:w-56"
                />
              </div>
              <CustomerSelect
                customers={customers}
                value={searchCustomerId === "ALL" ? "" : searchCustomerId}
                onValueChange={(id) => {
                  setSearchCustomerId(id ? String(id) : "ALL")
                  setCurrentPage(1)
                }}
                placeholder="All Customers"
                showMainBadge={true}
                className="h-8 text-xs font-normal w-[200px] sm:w-[220px]"
              />
              <Select
                value={searchSalesPersonId}
                onValueChange={(val) => {
                  setSearchSalesPersonId(val)
                  setCurrentPage(1)
                }}
              >
                <SelectTrigger className="h-8 text-xs w-[150px]">
                  <SelectValue placeholder="Sales Person" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem className="text-xs" value="ALL">All Sales Persons</SelectItem>
                  {salesPersons.map((sp) => (
                    <SelectItem className="text-xs" key={sp.id} value={String(sp.id)}>{sp.fullName || 'Unknown'}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select
                value={searchRouteId}
                onValueChange={(val) => {
                  setSearchRouteId(val)
                  setCurrentPage(1)
                }}
              >
                <SelectTrigger className="h-8 text-xs w-[130px]">
                  <SelectValue placeholder="Route" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem className="text-xs" value="ALL">All Routes</SelectItem>
                  {routes.map((r) => (
                    <SelectItem className="text-xs" key={r.id} value={String(r.id)}>{r.routeName || `Route #${r.id}`}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select
                value={searchIsTaxInvoice}
                onValueChange={(val) => {
                  setSearchIsTaxInvoice(val)
                  setCurrentPage(1)
                }}
              >
                <SelectTrigger className="h-8 text-xs w-[135px]">
                  <SelectValue placeholder="Invoice Type" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem className="text-xs" value="ALL">All Invoice Types</SelectItem>
                  <SelectItem className="text-xs" value="TAX">Tax Invoice</SelectItem>
                  <SelectItem className="text-xs" value="REGULAR">Regular Invoice</SelectItem>
                </SelectContent>
              </Select>
              <Select
                value={searchPaymentTypeId}
                onValueChange={(val) => {
                  setSearchPaymentTypeId(val)
                  setCurrentPage(1)
                }}
              >
                <SelectTrigger className="h-8 text-xs w-[150px]">
                  <SelectValue placeholder="Payment Type" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem className="text-xs" value="ALL">All Payment Types</SelectItem>
                  {paymentTypes.map((pt) => (
                    <SelectItem className="text-xs" key={pt.id} value={String(pt.id)}>
                      {pt.paymentTypeName}
                    </SelectItem>
                  ))}
                  <SelectItem className="text-xs" value="UNPAID">Unpaid / No Payment</SelectItem>
                </SelectContent>
              </Select>
              <Select
                value={searchStatus}
                onValueChange={(val) => {
                  setSearchStatus(val)
                  setCurrentPage(1)
                }}
              >
                <SelectTrigger className="h-8 text-xs w-[120px]">
                  <SelectValue placeholder="Status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem className="text-xs" value="ALL">All Statuses</SelectItem>
                  <SelectItem className="text-xs" value="Pending">Pending</SelectItem>
                  <SelectItem className="text-xs" value="Approved">Approved</SelectItem>
                  <SelectItem className="text-xs" value="Rejected">Rejected</SelectItem>
                  <SelectItem className="text-xs" value="Cancelled">Cancelled</SelectItem>
                </SelectContent>
              </Select>
              <Select
                value={searchDeliveryOrderStatus}
                onValueChange={(val) => {
                  setSearchDeliveryOrderStatus(val)
                  setCurrentPage(1)
                }}
              >
                <SelectTrigger className="h-8 text-xs w-[135px]">
                  <SelectValue placeholder="DO Status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem className="text-xs" value="ALL">All DO Statuses</SelectItem>
                  <SelectItem className="text-xs" value="Pending">DO Pending</SelectItem>
                  <SelectItem className="text-xs" value="Approved">DO Approved</SelectItem>
                  <SelectItem className="text-xs" value="Scheduled">DO Scheduled</SelectItem>
                  <SelectItem className="text-xs" value="Dispatched">DO Dispatched</SelectItem>
                  <SelectItem className="text-xs" value="In Transit">DO In Transit</SelectItem>
                  <SelectItem className="text-xs" value="Delivered">DO Delivered</SelectItem>
                  <SelectItem className="text-xs" value="Finalized">DO Finalized</SelectItem>
                  <SelectItem className="text-xs" value="Failed">DO Failed</SelectItem>
                  <SelectItem className="text-xs" value="Cancelled">DO Cancelled</SelectItem>
                </SelectContent>
              </Select>

              {/* Order Date Quick Preset */}
              <Select
                value={datePreset}
                onValueChange={handleDatePresetChange}
              >
                <SelectTrigger className="h-8 text-xs w-[125px]">
                  <SelectValue placeholder="Date Range" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem className="text-xs" value="ALL">All Dates</SelectItem>
                  <SelectItem className="text-xs" value="TODAY">Today</SelectItem>
                  <SelectItem className="text-xs" value="YESTERDAY">Yesterday</SelectItem>
                  <SelectItem className="text-xs" value="THIS_WEEK">This Week</SelectItem>
                  <SelectItem className="text-xs" value="THIS_MONTH">This Month</SelectItem>
                  {datePreset === "CUSTOM" && (
                    <SelectItem className="text-xs" value="CUSTOM">Custom Range</SelectItem>
                  )}
                </SelectContent>
              </Select>

              {/* Order Date From */}
              <Popover>
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    size="sm"
                    className={cn(
                      "h-8 justify-start text-left font-normal text-xs min-w-[130px] gap-1.5",
                      !startDate && "text-muted-foreground"
                    )}
                  >
                    <CalendarIcon className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                    <span>{startDate ? format(startDate, "dd/MM/yyyy") : "Order From"}</span>
                    {startDate && (
                      <span
                        role="button"
                        tabIndex={0}
                        className="ml-auto rounded-full p-0.5 hover:bg-slate-200 text-slate-500 hover:text-slate-700"
                        onClick={(e) => {
                          e.stopPropagation()
                          handleStartDateChange(undefined)
                        }}
                      >
                        <X className="h-3 w-3" />
                      </span>
                    )}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0" align="start">
                  <Calendar
                    mode="single"
                    selected={startDate}
                    onSelect={handleStartDateChange}
                    initialFocus
                  />
                </PopoverContent>
              </Popover>

              {/* Order Date To */}
              <Popover>
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    size="sm"
                    className={cn(
                      "h-8 justify-start text-left font-normal text-xs min-w-[130px] gap-1.5",
                      !endDate && "text-muted-foreground"
                    )}
                  >
                    <CalendarIcon className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                    <span>{endDate ? format(endDate, "dd/MM/yyyy") : "Order To"}</span>
                    {endDate && (
                      <span
                        role="button"
                        tabIndex={0}
                        className="ml-auto rounded-full p-0.5 hover:bg-slate-200 text-slate-500 hover:text-slate-700"
                        onClick={(e) => {
                          e.stopPropagation()
                          handleEndDateChange(undefined)
                        }}
                      >
                        <X className="h-3 w-3" />
                      </span>
                    )}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0" align="start">
                  <Calendar
                    mode="single"
                    selected={endDate}
                    onSelect={handleEndDateChange}
                    initialFocus
                  />
                </PopoverContent>
              </Popover>

              {isFilterActive && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={clearFilters}
                  className="h-8 px-2 text-xs text-slate-500 hover:text-red-600 ml-auto flex items-center gap-1"
                >
                  <X className="h-3 w-3" />
                  Clear Filters
                </Button>
              )}
            </div>
          </CardHeader>
          <CardContent className="p-0">
            {viewMode === "customer" ? (
              customerWiseLoading ? (
                <div className="flex items-center justify-center py-8">
                  <span className="animate-spin rounded-full h-8 w-8 border-b-2 border-gray-900 mr-2"></span>
                  Loading customer-wise orders...
                </div>
              ) : error && customerWiseOrders.length === 0 ? (
                <div className="text-center text-red-600 py-8">{error}</div>
              ) : customerGroups.length === 0 ? (
                <div className="text-center text-muted-foreground py-8">No sales orders found.</div>
              ) : (
                <Table className="text-xs">
                  <TableHeader>
                    <TableRow className="bg-gray-100">
                      <TableHead className="w-8"></TableHead>
                      <TableHead>Customer</TableHead>
                      <TableHead className="text-center">Orders</TableHead>
                      <TableHead className="text-center">Pending</TableHead>
                      <TableHead className="text-center">Approved</TableHead>
                      <TableHead className="text-center">Delivered</TableHead>
                      <TableHead className="text-center">Cancelled</TableHead>
                      <TableHead>Last Order Date</TableHead>
                      <TableHead className="text-right">Total Amount (LKR)</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {customerGroups.map((group) => {
                      const isExpanded = Boolean(expandedCustomers[group.key])
                      const cancelledOrRejected = group.cancelledCount + group.rejectedCount

                      return (
                        <Fragment key={group.key}>
                          <TableRow
                            className="cursor-pointer hover:bg-muted/50 transition select-none"
                            onClick={() => toggleCustomerExpanded(group.key)}
                          >
                            <TableCell className="py-2">
                              {isExpanded ? (
                                <ChevronDown className="h-4 w-4 text-muted-foreground" />
                              ) : (
                                <ChevronRight className="h-4 w-4 text-muted-foreground" />
                              )}
                            </TableCell>
                            <TableCell className="py-2">
                              <div className="font-semibold text-slate-900">{group.customerName}</div>
                              <div className="text-[11px] text-muted-foreground flex items-center gap-1.5 flex-wrap">
                                {group.customerType && <span>{group.customerType}</span>}
                                {group.customerType && group.contactNumber && <span>•</span>}
                                {group.contactNumber && <span>{group.contactNumber}</span>}
                              </div>
                            </TableCell>
                            <TableCell className="py-2 text-center">
                              <Badge className="bg-blue-100 text-blue-800 hover:bg-blue-100 border border-blue-200 font-semibold">
                                {group.orderCount} {group.orderCount === 1 ? "Order" : "Orders"}
                              </Badge>
                            </TableCell>
                            <TableCell className="py-2 text-center">
                              {group.pendingCount > 0 ? (
                                <span className="inline-flex items-center justify-center px-2 py-0.5 rounded-full text-xs font-semibold bg-amber-100 text-amber-800">
                                  {group.pendingCount}
                                </span>
                              ) : (
                                <span className="text-muted-foreground">0</span>
                              )}
                            </TableCell>
                            <TableCell className="py-2 text-center">
                              {group.approvedCount > 0 ? (
                                <span className="inline-flex items-center justify-center px-2 py-0.5 rounded-full text-xs font-semibold bg-green-100 text-green-800">
                                  {group.approvedCount}
                                </span>
                              ) : (
                                <span className="text-muted-foreground">0</span>
                              )}
                            </TableCell>
                            <TableCell className="py-2 text-center">
                              {group.deliveredCount > 0 ? (
                                <span className="inline-flex items-center justify-center px-2 py-0.5 rounded-full text-xs font-semibold bg-sky-100 text-sky-800">
                                  {group.deliveredCount}
                                </span>
                              ) : (
                                <span className="text-muted-foreground">0</span>
                              )}
                            </TableCell>
                            <TableCell className="py-2 text-center">
                              {cancelledOrRejected > 0 ? (
                                <span className="inline-flex items-center justify-center px-2 py-0.5 rounded-full text-xs font-semibold bg-red-100 text-red-700">
                                  {cancelledOrRejected}
                                </span>
                              ) : (
                                <span className="text-muted-foreground">0</span>
                              )}
                            </TableCell>
                            <TableCell className="py-2 font-medium">
                              {formatDate(group.latestOrderDate)}
                            </TableCell>
                            <TableCell className="py-2 text-right font-semibold text-green-700">
                              {group.totalAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </TableCell>
                          </TableRow>

                          {isExpanded && (
                            <TableRow className="bg-slate-50/80 hover:bg-slate-50/80">
                              <TableCell colSpan={9} className="p-3">
                                <div className="rounded-md border bg-white overflow-x-auto">
                                  <Table className="text-xs">
                                    <TableHeader>
                                      <TableRow className="bg-slate-100/80">
                                        <TableHead>Order #</TableHead>
                                        <TableHead>Type & Route</TableHead>
                                        <TableHead>Sales Person</TableHead>
                                        <TableHead>Order Date</TableHead>
                                        <TableHead>Delivery Date</TableHead>
                                        <TableHead>Dispatch Date</TableHead>
                                        <TableHead className="text-right">Amount (LKR)</TableHead>
                                        <TableHead>Payment Type</TableHead>
                                        <TableHead>SO Status</TableHead>
                                        <TableHead>DO Status</TableHead>
                                        <TableHead>Actions</TableHead>
                                      </TableRow>
                                    </TableHeader>
                                    <TableBody>
                                      {group.orders.map((order) => (
                                        <TableRow key={order.id} className="hover:bg-muted/40 transition">
                                          <TableCell className="py-2">
                                            <div className="font-semibold text-blue-700">{order.orderNumber}</div>
                                            {order.isTaxInvoice && (
                                              <div className="text-[11px] text-muted-foreground">(Tax Invoice)</div>
                                            )}
                                            {order.poNumber && (
                                              <div className="text-[10px] text-muted-foreground">PO: {order.poNumber}</div>
                                            )}
                                          </TableCell>
                                          <TableCell className="py-2">
                                            {renderOrderDeliveryBadges(order)}
                                          </TableCell>
                                          <TableCell className="py-2">
                                            {order.SalesPerson?.fullName || "-"}
                                          </TableCell>
                                          <TableCell className="py-2">
                                            <div>
                                              <div className="font-medium">{order.orderDate ? formatDate(order.orderDate) : formatDate(order.createdAt || "")}</div>
                                              {order.createdAt && (
                                                <div className="text-[10px] text-muted-foreground">
                                                  Created: {format(new Date(order.createdAt), "dd/MM/yy p")}
                                                </div>
                                              )}
                                            </div>
                                          </TableCell>
                                          <TableCell className="py-2">{formatDate(order.deliveryDate || "")}</TableCell>
                                          <TableCell className="py-2 font-medium">{formatDate(order.dispatchDate || "")}</TableCell>
                                          <TableCell className="text-right py-2">
                                            <span className="font-medium text-green-700">
                                              {Number(order.totalAmount ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                            </span>
                                          </TableCell>
                                          <TableCell className="py-2">{renderPaymentTypeBadges(order)}</TableCell>
                                          <TableCell className="py-2">{getStatusBadge(order.status)}</TableCell>
                                          <TableCell className="py-2">{getStatusBadge(order.deliveryOrderStatus ? order.deliveryOrderStatus : "Pending")}</TableCell>
                                          <TableCell className="py-2">{renderOrderActions(order)}</TableCell>
                                        </TableRow>
                                      ))}
                                    </TableBody>
                                  </Table>
                                </div>
                              </TableCell>
                            </TableRow>
                          )}
                        </Fragment>
                      )
                    })}

                    <TableRow className="bg-slate-100/90 hover:bg-slate-100/90 font-semibold border-t-2">
                      <TableCell className="py-2.5"></TableCell>
                      <TableCell className="py-2.5">
                        Total ({customerGroups.length} {customerGroups.length === 1 ? "Customer" : "Customers"})
                      </TableCell>
                      <TableCell className="py-2.5 text-center">
                        <Badge className="bg-slate-800 text-white hover:bg-slate-800">
                          {customerWiseTotals.orderCount} {customerWiseTotals.orderCount === 1 ? "Order" : "Orders"}
                        </Badge>
                      </TableCell>
                      <TableCell className="py-2.5 text-center text-amber-700">{customerWiseTotals.pendingCount}</TableCell>
                      <TableCell className="py-2.5 text-center text-green-700">{customerWiseTotals.approvedCount}</TableCell>
                      <TableCell className="py-2.5 text-center text-sky-700">{customerWiseTotals.deliveredCount}</TableCell>
                      <TableCell className="py-2.5 text-center text-red-700">{customerWiseTotals.cancelledRejectedCount}</TableCell>
                      <TableCell className="py-2.5">-</TableCell>
                      <TableCell className="py-2.5 text-right text-green-800">
                        {customerWiseTotals.totalAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              )
            ) : loading ? (
              <div className="flex items-center justify-center py-8">
                <span className="animate-spin rounded-full h-8 w-8 border-b-2 border-gray-900 mr-2"></span>
                Loading orders...
              </div>
            ) : error && salesOrders.length === 0 ? (
              <div className="text-center text-red-600 py-8">{error}</div>
            ) : totalOrders === 0 ? (
              <div className="text-center text-muted-foreground py-8">No sales orders found.</div>
            ) : (
              <>
                <Table className="text-xs">
                  <TableHeader>
                    <TableRow className="bg-gray-100">
                      <TableHead>Order #</TableHead>
                      <TableHead>Customer</TableHead>
                      <TableHead>Order Date</TableHead>
                      <TableHead>Delivery Date</TableHead>
                      <TableHead>Dispatch Date</TableHead>
                      <TableHead className="text-right">Amount (LKR)</TableHead>
                      <TableHead>Payment Type</TableHead>
                      <TableHead>SO Status</TableHead>
                      <TableHead>DO Status</TableHead>
                      <TableHead>Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {salesOrders.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={10} className="text-center py-8">
                          <div className="text-muted-foreground">
                            <p>No orders on this page</p>
                          </div>
                        </TableCell>
                      </TableRow>
                    ) : (
                      salesOrders.map((order) => (
                        <TableRow key={order.id} className="hover:bg-muted/50 transition">
                          <TableCell className="py-2">
                            <div>
                              <div className="font-semibold text-blue-700">{order.orderNumber}</div>
                              <div className="text-sm text-muted-foreground">{order.isTaxInvoice ? " (Tax Invoice)" : ""}</div>
                            </div>
                          </TableCell>
                          <TableCell className="py-2">
                            <div>
                              <div className="font-medium">{order.customerName}</div>
                              <div className="text-xs text-muted-foreground flex items-center gap-1 flex-wrap">
                                <span>{order.customerType}</span>
                                <span>•</span>
                                {renderOrderDeliveryBadges(order)}
                              </div>
                            </div>
                          </TableCell>
                          <TableCell className="py-2">
                            <div>
                              <div className="font-medium">{order.orderDate ? formatDate(order.orderDate) : formatDate(order.createdAt || "")}</div>
                              {order.createdAt && (
                                <div className="text-[10px] text-muted-foreground">
                                  Created: {format(new Date(order.createdAt), "dd/MM/yy p")}
                                </div>
                              )}
                            </div>
                          </TableCell>
                          <TableCell className="py-2">{formatDate(order.deliveryDate || "")}</TableCell>
                          <TableCell className="py-2">
                            <div>
                              <div className="font-medium">{formatDate(order.dispatchDate || "")}</div>
                              {/* <div className="text-sm text-muted-foreground">{formatDate(order.timeSlot || "")}</div> */}
                            </div>
                          </TableCell>
                          <TableCell className="text-right py-2">
                            <span className="font-medium text-green-700">{Number(order.totalAmount ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                          </TableCell>
                          <TableCell className="py-2">{renderPaymentTypeBadges(order)}</TableCell>
                          <TableCell className="py-2">{getStatusBadge(order.status)}</TableCell>
                          {/* <TableCell>{getPaymentStatusBadge(order.paymentStatus ?? "Pending")}</TableCell> */}
                          <TableCell className="py-2">{getStatusBadge(order.deliveryOrderStatus ? order.deliveryOrderStatus : "Pending")}</TableCell>
                          <TableCell className="py-2">{renderOrderActions(order)}</TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>

                {/* Results Summary and Pagination */}
                <ResultsSummary />
                <PaginationControls />
              </>
            )}
          </CardContent>
        </Card>

        {/* View Order Dialog */}
        <Dialog open={!!viewOrder} onOpenChange={() => setViewOrder(null)}>
          <DialogContent className="max-w-7xl max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Sales Order Details</DialogTitle>
            </DialogHeader>
            {viewOrder && (
              <div className="space-y-4">
                <div className="grid grid-cols-3 gap-4">
                  <div><b>Order #:</b> {viewOrder.orderNumber}</div>
                  <div><b>Order Date:</b> {formatDate(viewOrder.orderDate)}</div>
                  <div><b>Delivery Date:</b> {formatDate(viewOrder.deliveryDate || "")}</div>
                  <div><b>Customer:</b> {viewOrder.customerName}</div>
                  <div><b>Route:</b> {viewOrder.Route?.routeName || routes.find(r => String(r.id) === String(viewOrder.routeId))?.routeName || "-"}</div>
                  {viewOrder.isDelivery ? <div><b>Dispatch Date:</b> {formatDate(viewOrder.dispatchDate || "")}</div> : null}
                  <div className="col-span-2"><b>{viewOrder.isDelivery ? 'Delivery' : 'Pickup'} Address:</b> {viewOrder.deliveryAddress}</div>
                  <div><b>Contact Number:</b> {viewOrder.contactNumber}</div>
                  <div><b>Order Type:</b>
                    <span className={`ml-2 px-2 py-1 rounded text-xs font-medium ${viewOrder.isDelivery
                      ? 'bg-green-100 text-green-700'
                      : 'bg-blue-100 text-blue-700'
                      }`}>
                      {viewOrder.isDelivery ? 'Delivery' : 'Pickup'}
                    </span>
                  </div>
                  {viewOrder.poNumber && <div><b>PO Number:</b> {viewOrder.poNumber}</div>}
                  <div><b>Status:</b> {getStatusBadge(viewOrder.status)}</div>
                  <div className="flex items-center gap-2"><b>Payment Type:</b> {renderPaymentTypeBadges(viewOrder)}</div>
                  {viewOrder.status === "Cancelled" && viewOrder.cancelReason && (
                    <div className="col-span-3 bg-red-50 p-3 rounded-lg border border-red-200">
                      <div className="text-xs font-semibold text-red-800">Cancellation Reason:</div>
                      <div className="text-sm text-red-700 mt-1">{viewOrder.cancelReason}</div>
                    </div>
                  )}
                  {viewOrder.SalesPerson && (
                    <div className="bg-amber-50 p-3 rounded col-span-3">
                      <b className="block mb-2">Sales Person Details</b>
                      <div className="grid grid-cols-3 gap-4">
                        <div><b>Name:</b> {viewOrder.SalesPerson.fullName || 'N/A'}</div>
                        <div><b>Mobile:</b> {viewOrder.SalesPerson.mobile || 'N/A'}</div>
                      </div>
                    </div>
                  )}
                  {viewOrder.isTaxInvoice && (
                    <div className="col-span-3">
                      <div className="grid grid-cols-3 gap-4 bg-blue-50 p-3 rounded">
                        <div><b>Tax Invoice:</b> Yes</div>
                        <div><b>Tax Rate:</b> {viewOrder.taxRate}%</div>
                        <div><b>Tax Number:</b> {viewOrder.customerTaxNumber}</div>
                      </div>
                    </div>
                  )}
                </div>
                <div>
                  <b>Items:</b>
                  <Table className="text-xs">
                    <TableHeader>
                      <TableRow className="bg-gray-100">
                        <TableHead>Item</TableHead>
                        <TableHead className="text-right">Quantity</TableHead>
                        <TableHead className="text-right">Free Qty</TableHead>
                        <TableHead className="text-right">Price</TableHead>
                        <TableHead className="text-right">Discount</TableHead>
                        <TableHead className="text-right">Discounted Price</TableHead>
                        <TableHead className="text-right">Excluding Tax</TableHead>
                        <TableHead className="text-right">Total</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {(viewOrder.items || []).map((item, idx) => {
                        const unit = item.item?.unit || (item.Item?.unit) || "";
                        const unitPrice = item.price;
                        const discountAmount = unitPrice * ((item.discount || 0) / 100);
                        const itemName = (item.item?.name || item.Item?.name || 'Unknown Item');
                        const taxRateValue = viewOrder.taxRate ? parseFloat(viewOrder.taxRate.toString()) / 100 : 0.18;
                        const itemTotals = calculateItemTotals(
                          item.qty,
                          item.price,
                          item.discount || 0,
                          item.isTaxItem || false,
                          viewOrder.isTaxInvoice || false,
                          taxRateValue
                        );

                        return (
                          <TableRow key={idx}>
                            <TableCell className="py-2">
                              <div className="font-medium">{itemName}</div>
                              <div className="text-xs text-muted-foreground space-y-1">
                                <div className="flex items-center gap-1">
                                  <div>{item.item?.barcode || item.Item?.sku || 'N/A'}</div>
                                  {item.code && (
                                    <span className="bg-blue-100 text-blue-700 px-1.5 py-0.5 rounded font-mono text-xs">
                                      {item.code}
                                    </span>
                                    // {/* <span className="text-xs text-muted-foreground">Customer Code</span> */}
                                  )}
                                </div>
                              </div>
                            </TableCell>
                            <TableCell className="py-2 text-right">{item.qty} {unit}</TableCell>
                            <TableCell className="py-2 text-right">
                              {(() => {
                                const freeQty = item.freeIssueQty ?? calculateFreeIssueQty(item, item.qty);
                                return freeQty > 0 ? (
                                  <Badge variant="outline" className="bg-purple-50 text-purple-700 border-purple-300 font-semibold text-xs">
                                    +{freeQty} Free
                                  </Badge>
                                ) : (
                                  <span className="text-xs text-muted-foreground">0</span>
                                );
                              })()}
                            </TableCell>
                            <TableCell className="py-2 text-right">{Number(unitPrice).toLocaleString('en-US', {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2
                            })}</TableCell>

                            <TableCell className="py-2 text-right">
                              {item.discount && item.discount > 0 ? (
                                <div className="text-red-600">
                                  <div className="text-xs">{item.discount}%</div>
                                  <div className="font-medium">- {Number(discountAmount).toLocaleString('en-US', {
                                    minimumFractionDigits: 2,
                                    maximumFractionDigits: 2
                                  })}</div>
                                </div>
                              ) : (
                                <span className="text-muted-foreground">No discount</span>
                              )}
                            </TableCell>

                            <TableCell className="py-2 text-right font-medium text-blue-700">
                              {item.isTaxItem ? (
                                (() => {

                                  return `${Number(itemTotals.afterDiscount).toLocaleString('en-US', {
                                    minimumFractionDigits: 2,
                                    maximumFractionDigits: 2
                                  })}`;
                                })()
                              ) : (
                                '-'
                              )}
                            </TableCell>


                            <TableCell className="py-2 text-right font-medium text-blue-700">
                              {item.isTaxItem ? (
                                (() => {
                                  return `${Number(itemTotals.excludingTaxAmount).toLocaleString('en-US', {
                                    minimumFractionDigits: 2,
                                    maximumFractionDigits: 2
                                  })}`;
                                })()
                              ) : (
                                '-'
                              )}
                            </TableCell>

                            <TableCell className="py-2 text-right font-medium text-green-700">
                              {Number(itemTotals.total).toLocaleString('en-US', {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2
                              })}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                  <div className="flex justify-end mt-4">
                    <div className="space-y-2 text-right">
                      {(() => {
                        let totalExcludingTax = 0;
                        let totalDiscount = 0;
                        let totalTax = 0;
                        const taxRateValue = viewOrder.taxRate ? parseFloat(viewOrder.taxRate.toString()) / 100 : 0.18;

                        (viewOrder.items || []).forEach(item => {
                          const isTaxItem = item.isTaxItem || item.item?.isTaxInclusive || item.Item?.isTaxInclusive || false;

                          // Use helper function to calculate item totals
                          const itemTotals = calculateItemTotals(
                            item.qty,
                            item.price,
                            item.discount || 0,
                            isTaxItem,
                            viewOrder.isTaxInvoice || false,
                            taxRateValue
                          );

                          totalExcludingTax += itemTotals.total;
                          totalDiscount += itemTotals.discountedAmount;

                          // Calculate tax for this item
                          if (isTaxItem) {
                            totalTax += itemTotals.total * taxRateValue;
                          }
                        });

                        return (
                          <>
                            <div className="text-sm font-medium">
                              Subtotal: <span className="font-bold">LKR {totalExcludingTax.toLocaleString('en-US', {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2
                              })}</span>
                            </div>
                            {totalTax > 0 && (
                              <div className="text-sm font-medium text-blue-600">
                                Tax ({viewOrder.taxRate}%): <span className="font-bold">+LKR {totalTax.toLocaleString('en-US', {
                                  minimumFractionDigits: 2,
                                  maximumFractionDigits: 2
                                })}</span>
                              </div>
                            )}
                            <div className="text-lg font-bold">
                              Total Amount: <span className="text-green-700">LKR {Number(viewOrder.totalAmount ?? 0).toLocaleString('en-US', {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2
                              })}</span>
                            </div>
                          </>
                        );
                      })()}
                    </div>
                  </div>
                </div>
                <div className="flex justify-between items-center pt-4 border-t">
                  <div>
                    <Label>Created At</Label>
                    <p className="font-medium">{viewOrder.createdAt ? format(new Date(viewOrder.createdAt), "PPP p") : ""}</p>
                    {viewOrder.createdUserName && (
                      <p className="font-medium text-xs text-muted-foreground">by {viewOrder.createdUserName}</p>
                    )}
                  </div>
                  <div className="flex gap-2">
                    {viewOrder.status === "Pending" && (
                      <Button onClick={() => handleApproveRejectOrder(viewOrder.id, "Approved")}
                        className="bg-green-600 hover:bg-green-700 focus:ring-green-500"
                        disabled={loading}
                      >
                        {loading ? "Approving..." : "Approve Order"}</Button>
                    )}
                    {viewOrder.status === "Approved" && viewOrder.deliveryOrderStatus === "Pending" && (
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <Button variant="outline" className="text-red-600 border-red-200 hover:bg-red-50 hover:text-red-700">
                            <Trash2 className="h-4 w-4 mr-2" />
                            Cancel Order
                          </Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle className="text-red-600">Cancel Finalized Order</AlertDialogTitle>
                            <AlertDialogDescription>
                              Are you sure you want to cancel the finalized order <strong>{viewOrder.orderNumber}</strong>?
                              <br /><br />
                              This action will:
                              <ul className="list-disc list-inside mt-2 space-y-1 text-sm text-muted-foreground">
                                <li>Update the order status to Cancelled</li>
                                <li>The order cannot be processed for delivery</li>
                              </ul>
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>Keep Order</AlertDialogCancel>
                            <AlertDialogAction
                              onClick={() => handleCancelOrder(viewOrder.id)}
                              className="bg-red-600 hover:bg-red-700 focus:ring-red-500"
                              disabled={loading}
                            >
                              {loading ? "Cancelling..." : "Yes, Cancel Order"}
                            </AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    )}
                  </div>
                </div>
              </div>

            )}

          </DialogContent>
        </Dialog>

        {/* Edit Order Dialog */}
        <Dialog open={!!editOrder} onOpenChange={() => setEditOrder(null)}>
          <DialogContent className="max-w-7xl max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Edit Sales Order</DialogTitle>
            </DialogHeader>
            {editOrder && (
              <div className="space-y-4">
                <div className="grid grid-cols-5 gap-4">
                  <div>
                    <Label htmlFor="orderDate">Order Date <span className="text-red-600">*</span></Label>
                    <Input
                      disabled
                      id="orderDate"
                      type="date"
                      value={editOrder.orderDate?.slice(0, 10) || ""}
                      onChange={e => setEditOrder({ ...editOrder, orderDate: e.target.value })}
                    />
                  </div>
                  <div className="col-span-2">
                    <Label htmlFor="customer">Customer <span className="text-red-600">*</span></Label>
                    <Input value={editOrder.customerName} disabled />
                  </div>

                  <div className="flex items-center space-x-2 min-w-[140px]">
                    <span className={`text-sm ${!editOrder.isDelivery ? 'text-blue-600 font-medium' : 'text-muted-foreground'}`}>
                      Pickup
                    </span>
                    <Switch
                      checked={editOrder.isDelivery}
                      onCheckedChange={(checked) => {
                        // If switching to pickup (checked = false), set delivery date to today
                        const updatedOrder = {
                          ...editOrder,
                          isDelivery: checked,
                          // Auto-set today's date when switching to pickup
                          deliveryDate: !checked ? getToday() : editOrder.deliveryDate
                        }
                        setEditOrder(updatedOrder)
                      }}
                    />
                    <span className={`text-sm ${editOrder.isDelivery ? 'text-green-600 font-medium' : 'text-muted-foreground'}`}>
                      Delivery
                    </span>
                  </div>
                  <div>
                    <Label htmlFor="editIsTaxInvoice">Tax Invoice</Label>
                    <div className="flex items-center space-x-3 mt-2">
                      <span className={`text-sm ${!(editOrder.isTaxInvoice && editOrder.customerIsTaxInclusive) ? 'text-blue-600 font-medium' : 'text-muted-foreground'}`}>
                        Regular
                      </span>
                      <Switch
                        id="editIsTaxInvoice"
                        checked={(editOrder.isTaxInvoice || false) && (editOrder.customerIsTaxInclusive || false)}
                        disabled={!editOrder.customerIsTaxInclusive}
                        onCheckedChange={(checked) => {
                          setEditOrder({ ...editOrder, isTaxInvoice: checked && (editOrder.customerIsTaxInclusive || false) })
                        }}
                      />
                      <span className={`text-sm ${(editOrder.isTaxInvoice && editOrder.customerIsTaxInclusive) ? 'text-green-600 font-medium' : 'text-muted-foreground'}`}>
                        Tax Invoice
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground mt-1">
                      {editOrder.customerIsTaxInclusive
                        ? editOrder.isTaxInvoice
                          ? `Tax Number: ${editOrder.customerTaxNumber}`
                          : "Regular invoice"
                        : "Customer does not support tax invoices"}
                    </p>
                  </div>
                </div>
                <div className="grid grid-cols-5 gap-4">
                  <div>
                    <Label htmlFor="deliveryDate">Delivery Date <span className="text-red-600">*</span></Label>
                    <Input
                      id="deliveryDate"
                      type="date"
                      min={getToday()}
                      value={editOrder.deliveryDate?.slice(0, 10) || ""}
                      onChange={e => setEditOrder({ ...editOrder, deliveryDate: e.target.value })}
                    />
                  </div>
                  <div className="col-span-2">
                    <Label htmlFor="deliveryAddress">
                      {editOrder.isDelivery ? "Delivery Address" : "Address"}
                      <span className="text-red-600">*</span>
                    </Label>
                    <div className="flex gap-4">
                      <div className="flex-1">
                        <Input
                          id="deliveryAddress"
                          placeholder={editOrder.isDelivery ? "Enter delivery address" : "Enter address"}
                          value={editOrder.deliveryAddress || ""}
                          onChange={e => setEditOrder({ ...editOrder, deliveryAddress: e.target.value })}
                        />
                      </div>
                    </div>
                  </div>

                  {editOrder.isDelivery && (
                    <div>
                      <Label htmlFor="dispatchDate">Dispatch Date<span className="text-red-600">*</span></Label>
                      <Input
                        id="dispatchDate"
                        type="date"
                        min={getToday()}
                        value={editOrder.dispatchDate?.slice(0, 10) || ""}
                        onChange={e => setEditOrder({ ...editOrder, dispatchDate: e.target.value })}
                      />
                    </div>
                  )}
                  <div>
                    <Label htmlFor="editSalesPerson">Sales Person</Label>
                    <Select
                      value={editOrder.idSalesPerson ? String(editOrder.idSalesPerson) : ""}
                      onValueChange={(value) => {
                        setEditOrder({ ...editOrder, idSalesPerson: Number(value) })
                      }}
                    >
                      <SelectTrigger id="editSalesPerson">
                        <SelectValue placeholder="Select sales person" />
                      </SelectTrigger>
                      <SelectContent>
                        {salesPersons.map((sp) => (
                          <SelectItem key={sp.id} value={String(sp.id)}>
                            {sp.fullName}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label htmlFor="editPoNumber">
                      PO Number
                    </Label>
                    <Input
                      id="editPoNumber"
                      placeholder="Enter PO Number"
                      value={editOrder.poNumber}
                      onChange={(e) => setEditOrder({ ...editOrder, poNumber: e.target.value })}
                    />
                  </div>
                </div>

                <div>
                  <Label>Order Items <span className="text-red-600">*</span></Label>
                  <div className="border rounded-lg overflow-hidden">
                    <Table>
                      <TableHeader>
                        <TableRow className="bg-muted/50">
                          <TableHead>Item</TableHead>
                          <TableHead>Quantity</TableHead>
                          <TableHead>Free Qty</TableHead>
                          <TableHead>Price</TableHead>
                          <TableHead>Discount (%)</TableHead>
                          <TableHead>Discounted Amount</TableHead>
                          <TableHead>Excluding Tax</TableHead>
                          <TableHead>Total</TableHead>
                          <TableHead className="w-10"></TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {editOrder.items.map((item, index) => {
                          const unit = item.item?.unit || item.Item?.unit || "";
                          const unitPrice = item.price;
                          const isTaxItem = item.isTaxItem || item.item?.isTaxInclusive || item.Item?.isTaxInclusive || false;
                          const taxRateValue = editOrder.taxRate ? parseFloat(editOrder.taxRate.toString()) / 100 : 0.18;

                          const itemTotals = calculateItemTotals(
                            item.qty,
                            unitPrice,
                            item.discount || 0,
                            isTaxItem,
                            editOrder.isTaxInvoice || false,
                            taxRateValue
                          );

                          const itemName = item.item?.name || item.Item?.name || 'Unknown Item';

                          return (
                            <TableRow key={index}>
                              <TableCell>
                                <div className="font-medium text-sm">{itemName}</div>
                                <div className="text-xs text-muted-foreground flex items-center gap-1 mt-0.5">
                                  <span>{item.item?.barcode || item.Item?.sku || 'N/A'}</span>
                                  {item.customerItemCode && (
                                    <span className="bg-blue-100 text-blue-700 px-1.5 py-0.5 rounded font-mono text-xs">
                                      {item.customerItemCode.code}
                                    </span>
                                  )}
                                </div>
                              </TableCell>
                              <TableCell>
                                <Input
                                  type="number"
                                  placeholder="Qty"
                                  className="w-20"
                                  value={item.qty}
                                  onChange={e => {
                                    const updatedItems = [...editOrder.items]
                                    updatedItems[index].qty = Number(e.target.value)
                                    setEditOrder({ ...editOrder, items: updatedItems })
                                  }}
                                />
                              </TableCell>
                              <TableCell className="text-sm">
                                {(() => {
                                  const freeQty = calculateFreeIssueQty(item, item.qty)
                                  return freeQty > 0 ? (
                                    <Badge variant="outline" className="bg-purple-50 text-purple-700 border-purple-300 font-semibold text-xs">
                                      +{freeQty} Free
                                    </Badge>
                                  ) : (
                                    <span className="text-xs text-muted-foreground">0</span>
                                  )
                                })()}
                              </TableCell>
                              <TableCell className="text-sm">
                                LKR {Number(unitPrice ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </TableCell>
                              <TableCell>
                                <Input
                                  type="number"
                                  min={0}
                                  max={100}
                                  placeholder="0"
                                  className="w-max"
                                  value={item.discount || 0}
                                  onChange={e => {
                                    const updatedItems = [...editOrder.items]
                                    updatedItems[index].discount = Number(e.target.value)
                                    setEditOrder({ ...editOrder, items: updatedItems })
                                  }}
                                />
                              </TableCell>
                              <TableCell className="text-sm font-medium">
                                LKR {Number(itemTotals.afterDiscount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </TableCell>
                              {editOrder.isTaxInvoice && (
                                <TableCell className="text-sm">
                                  {isTaxItem ? (
                                    <span className="font-medium text-blue-700">
                                      LKR {itemTotals.excludingTaxAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                    </span>
                                  ) : (
                                    <span className="text-muted-foreground">-</span>
                                  )}
                                </TableCell>
                              )}
                              <TableCell className="text-sm">
                                {item.discount && item.discount > 0 ? (
                                  <div className="space-y-0.5">
                                    <div className="text-xs text-muted-foreground line-through">
                                      LKR {Number(unitPrice * item.qty).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                    </div>
                                    <div className="font-medium text-green-700">
                                      LKR {itemTotals.total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                    </div>
                                  </div>
                                ) : (
                                  <span className="font-medium">
                                    LKR {itemTotals.total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                  </span>
                                )}
                              </TableCell>
                              <TableCell>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-7 w-7 text-red-500 hover:text-red-700 hover:bg-red-50"
                                  onClick={() => {
                                    const updatedItems = editOrder.items.filter((_, i) => i !== index)
                                    setEditOrder({ ...editOrder, items: updatedItems })
                                  }}
                                  title="Remove item"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </Button>
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </div>
                </div>

                <div className="flex justify-between items-end pt-4 border-t">
                  <div className="space-y-1">
                    <div className="text-sm text-muted-foreground">
                      Total Items: {editOrder.items.length}
                    </div>
                    {(() => {
                      let totalExcludingTax = 0;
                      let totalDiscount = 0;
                      let totalTax = 0;
                      let totalWeight = 0;
                      const taxRateValue = editOrder.taxRate ? parseFloat(editOrder.taxRate.toString()) / 100 : 0.18;

                      for (const item of editOrder.items) {
                        const unitWeight = item?.item?.weight || item?.Item?.weight || 1;
                        const isTaxItem = item.isTaxItem || item.item?.isTaxInclusive || item.Item?.isTaxInclusive || false;

                        // Use helper function to calculate item totals
                        const itemTotals = calculateItemTotals(
                          item.qty,
                          item.price,
                          item.discount || 0,
                          isTaxItem,
                          editOrder.isTaxInvoice || false,
                          taxRateValue
                        );

                        totalExcludingTax += itemTotals.total;
                        totalDiscount += itemTotals.discountedAmount;
                        totalWeight += item.qty * unitWeight;

                        // Calculate tax for this item
                        if (isTaxItem) {
                          totalTax += itemTotals.total * taxRateValue;
                        }
                      }

                      const finalTotal = totalExcludingTax + totalTax;

                      return (
                        <div className="space-y-1">
                          <div className="text-sm font-medium">
                            Subtotal: LKR {totalExcludingTax.toLocaleString('en-US', {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2
                            })}
                          </div>
                          {totalTax > 0 && (
                            <div className="text-sm font-medium text-blue-600">
                              Tax ({editOrder.taxRate}%): +LKR {totalTax.toLocaleString('en-US', {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2
                              })}
                            </div>
                          )}
                          <div className="text-lg font-bold">
                            Total Amount: LKR {finalTotal.toLocaleString('en-US', {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2
                            })}
                          </div>
                        </div>
                      )
                    })()}
                  </div>
                  <Button onClick={handleEditOrder}>Save Changes</Button>
                </div>
                {error && <div className="text-red-600">{error}</div>}
              </div>
            )}
          </DialogContent>
        </Dialog>
      </div>
    </ERPLayout>
  )
}
