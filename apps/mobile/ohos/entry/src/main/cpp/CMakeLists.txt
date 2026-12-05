cmake_minimum_required(VERSION 3.18)
project(rcodex_harmony_install LANGUAGES C CXX)
find_program(RCODEX_CARGO cargo REQUIRED)
get_filename_component(RCODEX_COMPILER_DIR "${CMAKE_C_COMPILER}" DIRECTORY)
set(RCODEX_RUST_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../../../../native/install_core")
set(RCODEX_RUST_TARGET "${CMAKE_CURRENT_BINARY_DIR}/rust-target")
if(DEFINED ENV{CARGO_TARGET_DIR})
  set(RCODEX_RUST_TARGET "$ENV{CARGO_TARGET_DIR}")
endif()
set(RCODEX_RUST_LIB "${RCODEX_RUST_TARGET}/aarch64-unknown-linux-ohos/release/librcodex_harmony_install.a")
add_custom_target(rcodex_install_rust
  BYPRODUCTS "${RCODEX_RUST_LIB}"
  COMMAND "${CMAKE_COMMAND}" -E env
    "CARGO_TARGET_DIR=${RCODEX_RUST_TARGET}"
    "CARGO_BUILD_JOBS=2"
    "CARGO_TARGET_AARCH64_UNKNOWN_LINUX_OHOS_LINKER=${RCODEX_COMPILER_DIR}/aarch64-unknown-linux-ohos-clang"
    "CC_aarch64_unknown_linux_ohos=${RCODEX_COMPILER_DIR}/aarch64-unknown-linux-ohos-clang"
    "CXX_aarch64_unknown_linux_ohos=${RCODEX_COMPILER_DIR}/aarch64-unknown-linux-ohos-clang++"
    "AR_aarch64_unknown_linux_ohos=${RCODEX_COMPILER_DIR}/llvm-ar"
    "${RCODEX_CARGO}" build --locked --release --target aarch64-unknown-linux-ohos
  WORKING_DIRECTORY "${RCODEX_RUST_DIR}" VERBATIM)
add_library(rcodex_install SHARED install_napi.cpp)
add_dependencies(rcodex_install rcodex_install_rust)
target_compile_features(rcodex_install PRIVATE cxx_std_17)
target_compile_options(rcodex_install PRIVATE -Wall -Wextra -ffunction-sections -fdata-sections)
target_link_options(rcodex_install PRIVATE -Wl,--gc-sections -Wl,--exclude-libs,ALL)
set_target_properties(rcodex_install PROPERTIES CXX_VISIBILITY_PRESET hidden VISIBILITY_INLINES_HIDDEN ON)
target_link_libraries(rcodex_install PRIVATE "${RCODEX_RUST_LIB}" libace_napi.z.so)
